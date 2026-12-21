# Poseidon Swarm

A live control room for searching for people lost at sea with three drones and two rescue boats.
It is designed for the coast guard officer on watch: take the distress report, launch the search, see what every
drone sees, follow the radio, redirect any vehicle, and review every mission afterwards.

The fleet, the person and the camera pictures are simulated. No real vehicles are connected, and the chart is not
for navigation.

![A drone has found the person and two boats are on their way](assets/found.png)

## Start

You need Python 3.10+ and, for the first start only, Node.js 20.19+.

- **Windows:** double-click `start.bat`
- **macOS or Linux:** `python3 start.py`

The first start installs what it needs and takes a few minutes. The control room then opens at `http://localhost:8000`.

**New here?** Press **Run the system demo**. It plays one complete rescue, stops at the key moments to explain the
screen, and lets you give an order yourself.

## What's new in version 2.1

- **Two drones stay with the person once found.** Before this, the drones passed the position on and kept moving, so
  the person was in view only a small part of the time, although the screen suggested otherwise. The two nearest drones
  now hold over them, and circle the last position if waves hide them. The third waits in reserve
- **The screen says when the person was last seen**, and warns after a minute without a sighting
- **The results were measured again** with this rule and the safety rules switched on, as the control room runs them

## What's new in version 2

Version 1 was the dashboard from the thesis. Version 2 is a rebuild, with a new simulator and new results.

- **A control room instead of a demo screen:** distress reports, drone cameras, radio traffic, alerts that must be
  acknowledged, orders to any vehicle, and numbered mission reports
- **Your own coast:** automatic location, live weather read again during the mission, and a sea chart
- **English, French and Arabic**, day and night displays, and layouts for tablets and phones
- **A new simulator:** real units, radio that drops messages, battery use, vehicle failures and realistic storms
- **A new trained search model**, compared with two standard searches on the same 1,500 missions
- **Safety rules** that overrule every search method, and a button that calls all drones back
- **A better drift forecast** that corrects itself while a drone follows the person
- **One-step start**, and it runs without the private models
- **Fixed from version 1:** the dashboard ran its search model incorrectly, the drift forecast used wrong inputs, and
  the comparison searches steered the wrong way. The version 1 results should no longer be used

Version 1 is still available under the tag `v1.0.0`.

## What you can do

- **Open on your own coast:** the console asks the device where it is, finds the nearest coastal town and loads its
  chart and live weather. On a moving ship it follows. You can also choose a station by hand
- **Work with live weather:** it is read again every 10 minutes, also during a mission, and the drift forecast follows
- **Take a distress report:** what happened, who called, last known position, and how long ago. The search starts
  where wind and current have carried the person since then
- **Watch the drone cameras:** the main picture switches to whichever drone sees the person, and freezes when its
  radio link drops
- **Follow the radio:** every message between the vehicles, who missed it, and how good each link is
- **Give orders:** send a drone or boat to a position, and return it to the search plan when you want
- **See the forecast:** the pink zone is where the person can drift in the next 10 minutes
- **Handle alerts:** person found, low battery, vehicle lost, radio silence. An alarm stays on every open screen
  until someone acknowledges it
- **Work in English, French or Arabic**, by day or with a low-glare night display
- **Replay and report:** every mission is numbered and saved on your computer, with a printable report and a log file

Missions run in real time, or up to 60 times faster.

![The same screen in Arabic with the night display](assets/night.png)

## How it works

The search area drifts with the wind and current, because the person does too. Each vehicle knows only what it has
seen itself or heard by radio. In bad weather, messages get lost and vehicles can fail.

Once a drone finds the person, the two nearest drones stay with them and the third waits in reserve. If the person is
lost for two minutes, it searches again. Both boats head for where the person is drifting.

The drift forecast combines wind, current and waves. Once a drone is following the person, it is corrected by how
they actually move. In 15,000 simulated cases the person was inside the forecast zone 90% of the time, which is
what it is designed for.

Fixed safety rules have the last word over every search method and every order. A drone flies back while its battery
still covers the way with 15% to spare, or when it has heard nobody for five minutes. The drones keep to different
heights, the boats stay at least 50 m apart and off the land, and the operator is warned when wind or waves pass the
vehicles' limits and can call every drone back. In 1,500 simulated missions these rules did not lower the rescue rate.

There are three ways to search:

| Method | What it does |
|---|---|
| Trained model | A neural network for each type of vehicle. Not included, see below |
| Adaptive search | Each drone heads for the nearest water that has not been searched well |
| Parallel sweep | Fixed parallel lines, as in a standard search pattern |

## Results

<!-- results:start -->
500 simulated missions per sea and method, the same missions for every method, 40 minutes each. Ranges are 95% intervals. Times are medians over successful missions.

| Sea | Method | Rescued | Median time to find | Median time to rescue |
|---|---|---|---|---|
| Calm seas | Trained model | 100% (99–100) | 4.8 min | 6.2 min |
| Calm seas | Adaptive search | 100% (99–100) | 6.1 min | 6.8 min |
| Calm seas | Parallel sweep | 99% (98–100) | 6.5 min | 7.2 min |
| Choppy seas | Trained model | 97% (95–98) | 5.8 min | 7.2 min |
| Choppy seas | Adaptive search | 97% (95–98) | 8.0 min | 9.0 min |
| Choppy seas | Parallel sweep | 96% (94–98) | 8.5 min | 9.2 min |
| Storm | Trained model | 74% (70–78) | 12.2 min | 13.7 min |
| Storm | Adaptive search | 70% (66–74) | 15.5 min | 16.7 min |
| Storm | Parallel sweep | 66% (62–70) | 15.7 min | 16.5 min |
<!-- results:end -->

**Finding people in drone photos.** The detection model scores 0.79 mAP@50 with 81% recall on validation images from the
same kind of drone footage. It has not been tested on an independent set.

**Forecasting drift.** A forecast 10 minutes ahead is off by 85 m on average from the weather alone, and by 65 m once a
drone has followed the person for 10 minutes. Both are for simulated drift.

These are simulations, not trials at sea. A real search would face effects that are not modelled here.

## The trained models

The search and detection models are private, so they are not in this repository. The dashboard works without them:
it uses the adaptive search, and the footage page is switched off. **Contact me for access** on
[LinkedIn](https://www.linkedin.com/in/anass-ouzaouit/).

You can watch the trained model in the [online demo](https://huggingface.co/spaces/anVSS1/Poseidon-Swarm-Demo).

## Built with

Python, FastAPI, NumPy, React and Leaflet. Chart by [EMODnet Bathymetry](https://emodnet.ec.europa.eu/en/bathymetry),
buoys and lights by [OpenSeaMap](https://www.openseamap.org), weather by [Open-Meteo](https://open-meteo.com),
coastal towns by [GeoNames](https://www.geonames.org) (CC BY 4.0).

This project began as a master's thesis by Anass Ouzaouit at Chouaib Doukkali University, El Jadida, and has been
substantially rebuilt since. The results here replace the ones in the thesis.

## Citation

If you use Poseidon Swarm in your work, please cite it using the DOI [10.5281/zenodo.25467137](https://doi.org/10.5281/zenodo.25467137) or the metadata in [CITATION.cff](CITATION.cff). [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25467137.svg)](https://doi.org/10.5281/zenodo.25467137)
