@echo off
chcp 936 >nul
cd /d "%~dp0.."
title MySQL index layer

echo ================================================================
echo   MySQL Index Layer  (optional read model)
echo ----------------------------------------------------------------
echo   db.bat              create database and tables
echo   db.bat --sync       init, then sync once from peer0
echo   db.bat --rebuild    wipe index tables and rebuild from genesis
echo   db.bat --stats      print SQL statistics
echo ================================================================
echo.

node backend/db/init.js %*

echo.
echo [done] press any key to close
pause
