@echo off
chcp 936 >nul
cd /d "%~dp0.."
title 一键演示

echo ================================================================
echo   一键演示：重置链 → 起 Hardhat → 部署合约 → 起成员 → 灌数据 → 开大屏
echo ================================================================
echo   会重置整条 EVM 链并重新部署合约，适合答辩前准备
echo ================================================================
echo.

echo [1/3] 启动联盟链网络（新窗口，请勿关闭）...
start "联盟链网络 · Hardhat + 5 成员" /D "%~dp0.." cmd /k node backend/start.js --reset

echo [2/3] 等待 Hardhat 启动、合约部署与节点就绪（约 15 秒）...
timeout /t 15 /nobreak >nul

echo [3/3] 灌注演示数据...
node backend/seed/seed.js

echo.
echo [完成] 正在打开浏览器...
start "" http://127.0.0.1:8080

echo.
echo 演示结束后，运行 stop.bat 可停止全部节点（含 Hardhat）。
pause
