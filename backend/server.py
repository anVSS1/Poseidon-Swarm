"""Control room server: one mission at a time, shared by every open console.

    python server.py        then open http://localhost:8000
"""
import asyncio
import json
import os
import random
from datetime import datetime, timezone

import uvicorn
from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import coast
import detector
import store
from mission import STEP_S, Mission, MissionError, trained_model_available
from weather_service import WeatherService, describe

app = FastAPI(title="Poseidon Swarm control room")
ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8000", "http://127.0.0.1:8000"]
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"],
                   allow_headers=["Content-Type"])


@app.exception_handler(MissionError)
async def mission_error(_, e):
    return JSONResponse({"detail": str(e), "key": e.key, "p": e.p}, 400)


# The demo is the same rescue every time and needs no internet connection.
DEMO = {"lat": 30.42, "lng": -10.0, "seed": 304, "speed": 20, "weather": {
    "wind_speed": 7.5, "wind_dir": 350, "wave_height": 1.6, "wave_period": 7.0, "current_speed": 0.4,
    "current_dir": 215, "visibility_km": 14, "label": "Choppy seas", "source": "fixed demo weather"}}


WEATHER_EVERY_S = 600        # Open-Meteo has a new reading every 15 minutes


class CustomWeather(BaseModel):
    wind_speed: float = Field(ge=0, le=30)
    wind_dir: float = Field(ge=0, le=360)
    wave_height: float = Field(ge=0, le=10)
    wave_period: float = Field(6, ge=2, le=20)
    current_speed: float = Field(ge=0, le=3)
    current_dir: float = Field(ge=0, le=360)
    visibility_km: float = Field(10, ge=0.1, le=100)


class Start(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    sea: str = Field("live", pattern="^(live|calm|choppy|storm|custom)$")
    weather: CustomWeather | None = None
    method: str = Field("adaptive", pattern="^(trained|adaptive|sweep)$")
    speed: int = Field(1, ge=1, le=60)
    seed: int | None = None
    kind: str = Field("overboard", pattern="^(overboard|swimmer|sinking|other)$")
    source: str = Field("radio", pattern="^(radio|phone|beacon|lookout)$")
    notes: str = Field("", max_length=500)
    last_seen_min: float = Field(0, ge=0, le=180)


class Control(BaseModel):
    action: str = Field(pattern="^(pause|resume|end|speed)$")
    speed: int = Field(10, ge=1, le=60)


class Ack(BaseModel):
    entries: list[int] | None = None       # positions in the log; everything when left out


class Recall(BaseModel):
    agent: str | None = None               # every drone when left out


class Order(BaseModel):
    agent: str
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)


class Room:
    def __init__(self):
        self.clients, self.task, self.starting = set(), None, asyncio.Lock()
        self.mission, self.frames, self.comparison = None, [], None
        self.paused, self.speed, self.saved_as = False, 1, None
        self.report = {}
        self.demo, self.guide, self.explained = False, None, set()

    def state(self):
        if not self.mission:
            return {"type": "idle"}
        m = self.mission
        return {"type": "state", "frame": self.frames[-1], "log": m.log, "paused": self.paused,
                "speed": self.speed, "weather": m.weather, "datum": m.datum, "report": self.report,
                "comparison": self.comparison if m.finished else None, "saved_as": self.saved_as,
                "demo": self.demo, "guide": self.guide}

    async def send(self, message):
        text = json.dumps(message)
        for c in list(self.clients):
            try:
                await c.send_text(text)
            except Exception:
                self.clients.discard(c)

    async def start(self, r: Start):
        if self.mission and not self.mission.finished:
            raise MissionError("A mission is already running. End it first.")
        if r.sea == "custom":
            if not r.weather:
                raise MissionError("Enter the weather, or choose a sea state.")
            weather = r.weather.model_dump()
            label = describe(weather["wind_speed"], weather["wave_height"])
            weather |= {"label": label, "source": "entered by hand"}
        elif r.sea == "live":
            try:
                weather = await asyncio.to_thread(WeatherService.read_live, r.lat, r.lng)
            except Exception:       # never pass made-up numbers off as live ones
                raise MissionError("Live weather is not available for this position. Enter it by hand, or choose a sea state.")
        else:
            weather = WeatherService.get_simulated_weather(r.sea)
        seed = r.seed if r.seed is not None else random.randrange(1_000_000)
        m = await asyncio.to_thread(Mission, r.lat, r.lng, weather, r.method, seed, True, r.last_seen_min * 60)
        await self.open(m, r.speed, {"reference": await asyncio.to_thread(store.next_reference), "kind": r.kind,
                                     "source": r.source, "notes": r.notes.strip(), "last_seen_min": r.last_seen_min})

    async def start_demo(self):
        if self.mission and not self.mission.finished:
            raise MissionError("A mission is already running. End it first.")
        method = "trained" if trained_model_available() else "adaptive"
        m = await asyncio.to_thread(Mission, DEMO["lat"], DEMO["lng"], DEMO["weather"], method, DEMO["seed"])
        await self.open(m, DEMO["speed"], {"reference": "DEMO", "kind": "overboard", "source": "radio",
                                           "notes": "", "last_seen_min": 0}, demo=True)

    async def open(self, mission, speed, report, demo=False):
        self.report = {**report, "opened": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        self.mission, self.demo, self.guide, self.explained = mission, demo, None, set()
        self.frames, self.comparison, self.saved_as = [self.mission.snapshot()], None, None
        self.paused, self.speed = False, speed
        if demo:
            self.explain("start")
        await self.send({**self.state(), "type": "start"})
        self.task = asyncio.create_task(self.play())
        if mission.weather.get("source") == "live":
            self.weather_task = asyncio.create_task(self.follow_weather(mission))

    async def follow_weather(self, m):
        """Read the live weather again while the mission runs, and say so when it stops coming."""
        lost = False
        while True:
            await asyncio.sleep(WEATHER_EVERY_S)
            if m.finished or m is not self.mission:
                return
            try:
                new = await asyncio.to_thread(WeatherService.read_live, m.lat, m.lng)
            except Exception:
                if not lost and not m.finished:
                    m.note("warn", "Live weather has stopped updating. The last reading is still in use.")
                lost = True
                continue
            if m.finished:
                return
            lost = False
            m.update_weather(new)

    def explain(self, moment):
        """Demo only: stop the clock once at this moment so the console can explain it."""
        if moment not in self.explained:
            self.explained.add(moment)
            self.guide, self.paused = moment, True
            return True

    def demo_moment(self):
        m = self.mission
        if m.stage == "searching":
            return m.seconds >= 150 and self.explain("search")
        if m.stage == "found":
            return self.explain("found") or (m.world.fix_t[0, 3:] >= 0).any() and self.explain("boats")

    async def play(self):
        m = self.mission
        while not m.finished:
            await asyncio.sleep(STEP_S / self.speed)
            if self.paused:
                continue
            m.step()
            self.frames.append(m.snapshot())
            if self.demo:
                self.demo_moment()
            if not m.finished:
                await self.send(self.state())
        await self.finish()

    async def finish(self):
        m = self.mission

        def other():
            changes = list(m.weather_log)
            twin = Mission(m.lat, m.lng, changes.pop(0)[1], "sweep", m.seed, check=False)
            while not twin.finished:
                while changes and changes[0][0] <= twin.seconds:
                    twin.update_weather(changes.pop(0)[1])
                twin.step()
            return twin.summary()
        if m.method != "sweep" and m.stage != "stopped":
            self.comparison = {"method": "sweep", **await asyncio.to_thread(other)}
        self.paused, self.guide = False, "end" if self.demo else None
        info = {"demo": self.demo, "report": self.report, "reference": self.report["reference"], "datum": m.datum, "weather": m.weather, "method": m.method, "seed": m.seed,
                "summary": m.summary(), "comparison": self.comparison}
        self.saved_as = await asyncio.to_thread(store.save, info, self.frames, m.log)
        await self.send(self.state())

    async def control(self, c: Control):
        m = self.mission
        if not m or m.finished:
            raise MissionError("No mission is running.")
        if c.action == "speed":
            self.speed = c.speed
        elif c.action == "end":
            self.task.cancel()
            m.stage = "stopped"
            m.note("order", "Mission ended by the operator.")
            self.frames[-1] = m.snapshot()
            return await self.finish()
        else:
            self.paused = c.action == "pause"
            self.guide = None
        await self.send(self.state())


    async def acknowledge(self, entries):
        """Kept on the server, so one acknowledgement silences every console."""
        m = self.mission
        if not m:
            return
        for k, e in enumerate(m.log):
            if e["kind"] in ("alarm", "warn") and "ack" not in e and (entries is None or k in entries):
                e["ack"] = m.seconds
        await self.send(self.state())


room = Room()


@app.get("/api/system")
def system():
    return {"trained_model": trained_model_available(), "detector": detector.available(),
            "vehicles_connected": 0}


@app.get("/api/weather")
def weather(lat: float, lng: float):
    return WeatherService.get_live_weather(lat, lng)


@app.get("/api/coast")
def nearest_coast(lat: float = Query(ge=-70, le=70), lng: float = Query(ge=-180, le=180)):
    """Which stretch of coast this console is on."""
    return coast.near(lat, lng)


@app.get("/api/state")
def state():
    return room.state()


@app.get("/api/frames")
def frames():
    """Every frame so far, for consoles that join late."""
    return {"frames": room.frames}


@app.post("/api/start")
async def start(r: Start):
    async with room.starting:
        await room.start(r)
    return {"ok": True}


@app.post("/api/demo")
async def demo():
    async with room.starting:
        await room.start_demo()
    return {"ok": True}


@app.post("/api/control")
async def control(c: Control):
    await room.control(c)
    return {"ok": True}


@app.post("/api/ack")
async def ack(a: Ack):
    await room.acknowledge(a.entries)
    return {"ok": True}


@app.post("/api/order")
async def order(o: Order):
    if not room.mission or room.mission.finished:
        raise MissionError("No mission is running.")
    if (o.lat is None) != (o.lng is None):
        raise MissionError("Give both latitude and longitude.")
    room.mission.order(o.agent, o.lat, o.lng)
    room.frames[-1] = room.mission.snapshot()
    await room.send(room.state())
    return {"ok": True}


@app.post("/api/recall")
async def recall(r: Recall):
    if not room.mission or room.mission.finished:
        raise MissionError("No mission is running.")
    room.mission.recall(r.agent)
    room.frames[-1] = room.mission.snapshot()
    await room.send(room.state())
    return {"ok": True}


@app.get("/api/history")
def history():
    return store.recent()


@app.get("/api/history/{key}")
def replay(key: int):
    found = store.load(key)
    if not found:
        raise HTTPException(404, "This mission is no longer stored.")
    return found


@app.post("/api/detect")
async def detect(file: UploadFile = File(...)):
    if not detector.available():
        raise HTTPException(503, "The detection model is not installed on this computer.")
    data = await file.read(detector.MAX_BYTES + 1)
    if len(data) > detector.MAX_BYTES:
        raise HTTPException(413, "The file is larger than 50 MB.")
    try:
        return {"frames": await asyncio.to_thread(detector.detect, data, file.filename)}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.websocket("/ws")
async def ws(socket: WebSocket):
    origin = socket.headers.get("origin")
    same = origin and origin.split("://")[-1] == socket.headers.get("host")
    if (origin and not same and origin not in ORIGINS) or len(room.clients) >= 20:
        return await socket.close(1008)
    await socket.accept()
    room.clients.add(socket)
    try:
        await socket.send_text(json.dumps(room.state()))
        while True:
            await socket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        room.clients.discard(socket)


DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "dist")
if os.path.isdir(DIST):
    app.mount("/", StaticFiles(directory=DIST, html=True))

if __name__ == "__main__":
    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8000)))
