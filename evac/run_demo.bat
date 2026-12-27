@echo off
setlocal
cd /d "%~dp0"

echo [EvacMaps] Checking C engine binary...
if not exist "evac_engine.exe" if not exist "evac_engine" (
    echo [EvacMaps] Building evac_engine with mingw32-make...
    mingw32-make
    if errorlevel 1 (
        echo [EvacMaps] ERROR: Failed to build evac_engine. Ensure MinGW gcc and mingw32-make are installed.
        exit /b 1
    )
)

echo [EvacMaps] Checking React-Leaflet frontend build...
if not exist "frontend\dist\index.html" (
    echo [EvacMaps] Installing frontend dependencies and building dist/...
    pushd frontend
    call npm install
    if errorlevel 1 (
        popd
        echo [EvacMaps] ERROR: npm install failed.
        exit /b 1
    )
    call npm run build
    if errorlevel 1 (
        popd
        echo [EvacMaps] ERROR: npm run build failed.
        exit /b 1
    )
    popd
)

echo [EvacMaps] Starting HTTP bridge at http://localhost:8000 ...
python bridge.py
if errorlevel 1 (
    echo [EvacMaps] ERROR: Failed to run 'python bridge.py'. Ensure Python 3 is on your PATH.
    exit /b 1
)
