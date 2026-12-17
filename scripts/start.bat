@echo off
chcp 936 >nul
cd /d "%~dp0.."
title 联盟链网络 · Hardhat EVM + 5 成员

echo ================================================================
echo   自贸港跨境商品溯源与存证系统 · 联盟链网络
echo ================================================================
echo   账本：Hardhat Network（EVM，chainId 31337，PoA 自动出块）:8545
echo   合约：TraceRegistry（Solidity 0.8.24）
echo   成员：5 个联盟组织，各持一个链上账户签名提交
echo.
echo   启动脚本会自动完成：
echo     1) 检测 8545，没起就拉起 Hardhat 节点
echo     2) 合约未部署则自动编译并部署、注册 5 个成员
echo     3) 起 5 个成员节点进程 + 1 个应用网关
echo   关闭本窗口（或按 Ctrl+C）会一并停止 Hardhat 节点
echo.
echo   提示：加参数可重置整条链重新出块 —— start.bat --reset
echo ================================================================
echo.

node backend/start.js %*

echo.
echo [已退出] 联盟链网络已停止。
pause
