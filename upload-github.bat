@echo off
chcp 65001 >nul
echo === 1/2 上傳 App 專案到 toget300/zhaosha ===
cd /d "%~dp0"
if not exist .git git init -b main
git config user.name "toget300"
git config user.email "toget300@gmail.com"
git add .
git commit -m "zhaosha v1.0.0"
git remote remove origin 2>nul
git remote add origin https://github.com/toget300/zhaosha.git
git push -u origin main

echo === 2/2 上傳支援與隱私權政策網頁到 toget300/zhaosha-docs ===
cd /d "%~dp0"
if not exist docs-site mkdir docs-site
xcopy /y /e /q "docs\*" "docs-site\" >nul
cd /d "%~dp0docs-site"
if not exist .git git init -b main
git config user.name "toget300"
git config user.email "toget300@gmail.com"
git add .
git commit -m "privacy and support pages"
git remote remove origin 2>nul
git remote add origin https://github.com/toget300/zhaosha-docs.git
git push -u origin main

echo.
echo 完成！可以關掉這個視窗了。
pause
