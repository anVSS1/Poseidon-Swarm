/** Harbour names for orientation, with approximate positions. The first group can be
    chosen as the station on duty and also has a point at sea for its weather. */
const PORTS = [
  ['Agadir', 30.42, -9.6, [30.42, -10]], ['Essaouira', 31.51, -9.77, [31.5, -9.95]], ['Safi', 32.3, -9.24, [32.3, -9.45]],
  ['El Jadida', 33.25, -8.5, [33.35, -8.65]], ['Casablanca', 33.6, -7.61, [33.75, -7.75]],
  ['Mohammedia', 33.71, -7.39, [33.85, -7.5]], ['Rabat', 34.03, -6.83, [34.12, -7]], ['Kenitra', 34.26, -6.58, [34.35, -6.8]],
  ['Larache', 35.2, -6.15, [35.22, -6.35]], ['Tangier', 35.78, -5.81, [35.87, -5.95]],
  ['Al Hoceima', 35.25, -3.92, [35.4, -3.9]], ['Nador', 35.17, -2.93, [35.4, -2.8]], ['Sidi Ifni', 29.38, -10.17, [29.45, -10.4]],
  ['Tan-Tan', 28.49, -11.34, [28.62, -11.5]], ['Tarfaya', 27.94, -12.92, [28.05, -13.1]],
  ['Laayoune', 27.1, -13.42, [27.2, -13.65]], ['Dakhla', 23.7, -15.93, [23.65, -16.2]],
  ['Ceuta', 35.89, -5.31], ['Las Palmas', 28.14, -15.42], ['Gibraltar', 36.14, -5.36],
  ['Cádiz', 36.53, -6.28], ['Málaga', 36.72, -4.42], ['Almería', 36.83, -2.46], ['Faro', 37.01, -7.93],
  ['Lisbon', 38.7, -9.15], ['Oran', 35.71, -0.64], ['Algiers', 36.77, 3.06], ['Valencia', 39.45, -0.32],
  ['Barcelona', 41.36, 2.17], ['Marseille', 43.3, 5.36], ['Brest', 48.38, -4.49], ['Tunis', 36.81, 10.31],
]
export default PORTS
export const STATIONS = PORTS.filter(p => p[3]).map(([name, a, b, sea]) => ({ name, port: [a, b], sea }))
