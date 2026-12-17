@echo off
chcp 936 >nul
cd /d "%~dp0.."
title 运行测试

echo ================================================================
echo   运行测试套件（合约 10 项 + 单元 9 项 + 端到端 9 项）
echo ================================================================
echo   合约测试：Hardhat 内置 EVM，不需要先起链
echo   单元测试：纯函数与事件投影，不需要网络
echo   端到端测试：需要联盟链已启动（另开窗口跑 start.bat）并已 seed
echo ================================================================
echo.

echo [1/2] 合约测试 ...
call npm run chain:test
echo.

echo [2/2] 单元测试 + 端到端测试 ...
node --test test/unit.test.js test/e2e.test.js

echo.
pause
