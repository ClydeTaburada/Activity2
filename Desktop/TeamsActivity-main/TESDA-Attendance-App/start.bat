@echo off
echo Starting TESDA Attendance App...

echo Starting FastAPI Backend...
start cmd /c "venv\Scripts\activate && uvicorn api:app --host 127.0.0.1 --port 8000"

echo Starting Next.js Frontend...
cd frontend
start cmd /c "npm run dev"

echo Both servers are starting up!
echo The Frontend will be available at http://localhost:3000
echo The API is running at http://127.0.0.1:8000
pause
