@echo off
chcp 936 >nul
title 停止联盟链网络

echo ================================================================
echo   停止联盟链网络
echo ================================================================
echo   只结束占用下列端口的进程，不影响其他 node 程序：
echo   8545（Hardhat 账本节点）
echo   7001 7002 7003 7004 7005（5 个联盟成员节点）
echo   8080（网关）  5173（前端联调）
echo ================================================================
echo.

set FOUND=0
for %%P in (8545 7001 7002 7003 7004 7005 8080 5173) do (
  for /f "tokens=5" %%A in ('netstat -ano ^| findstr ":%%P " ^| findstr "LISTENING"') do (
    echo   停止端口 %%P 的进程 PID=%%A
    taskkill /PID %%A /F >nul 2>&1
    set FOUND=1
  )
)

if "%FOUND%"=="0" (
  echo   没有发现正在运行的节点，端口均已空闲。
) else (
  echo.
  echo [完成] 联盟链网络与 Hardhat 节点已停止。
)

echo.
pause
