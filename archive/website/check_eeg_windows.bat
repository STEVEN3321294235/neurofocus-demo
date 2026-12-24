@echo off
cd /d "%~dp0"
title NeuroFocus EEG Check

REM Checks the headset and saves raw data. Close the EEG bridge window first.
REM   check_eeg_windows.bat                         60-second check
REM   check_eeg_windows.bat COM5                    known outgoing port
REM   check_eeg_windows.bat --minutes 15 --name P1  record 15 minutes

if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" eeg_record.py %*
  goto end
)

where py >nul 2>nul
if %errorlevel%==0 (
  py eeg_record.py %*
  goto end
)

where python >nul 2>nul
if %errorlevel%==0 (
  python eeg_record.py %*
  goto end
)

echo Python not found. Please install Python first.

:end
pause
