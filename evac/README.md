# Predictive Disaster Evacuation Engine

A pure C11 spatio-temporal evacuation routing engine paired with a Python stdlib HTTP bridge and a React + Vite + Canvas 2D command center UI.

## 1. Build the C Engine

From inside `evac/`:

```powershell
# Windows (MinGW)
mingw32-make

# Linux / macOS / WSL
make
```

This builds `evac_engine` (`evac_engine.exe` on Windows).

### Terminal Benchmark (1,000-node map)

```powershell
python gen_city.py
./evac_engine --benchmark city_1000.txt
```

## 2. Production Run (Single Command)

Build the React frontend once, then serve everything on `http://localhost:8000` via `bridge.py`:

```powershell
cd frontend
npm install
npm run build
cd ..
python bridge.py
```

*(On this Windows machine, if `python` points to the Microsoft Store stub, use `"C:\Users\Monisha M\AppData\Local\Programs\Python\Python314\python.exe" bridge.py`.)*

Open **http://localhost:8000** in your browser.

## 3. Development Mode (Hot Reload)

Run the Python bridge on port `8000` and Vite dev server (with `/map`, `/bridges`, `/plan` proxy) in two terminals:

```powershell
# Terminal 1 (from evac/)
python bridge.py

# Terminal 2 (from evac/frontend/)
npm run dev
```

Open the Vite URL printed in Terminal 2 (typically **http://localhost:5173**).
