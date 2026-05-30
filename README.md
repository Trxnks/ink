# ink

A procedural real-time tattoo mockup engine that natively runs in the browser.

## Features
- **Procedural Skin Engine**: Simulates pores, hair, redness, oiliness, surface distortion, smoothness, roughness, and age.
- **Tattoo Engine**: Configurable ink density, opacity, absorption, edge bleed, skin reaction, swelling/bump, pore reveal, and fade/age.
- **Dynamic Interaction**: The tattoo dynamically interacts with the skin layer as you drag, rotate, and scale.
- **Exporting**: Supports exporting transparent PNGs with the skin interaction embedded inside the artwork alpha, or full mockup PNGs.

## Run Locally

Since this engine is a pure HTML/JS canvas application, you can run it via any local web server.

Using Python 3:
```bash
python3 -m http.server 8080
```
Then navigate to `http://localhost:8080`

## Stack
- Vanilla JavaScript, HTML, and CSS (Zero Dependencies)
- Procedural CPU Canvas 2D Rendering
