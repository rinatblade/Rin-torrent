@echo off
chcp 65001 >nul
title Rin-torrent: сборка
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Не найден Node.js. Установите версию LTS с https://nodejs.org и запустите этот файл снова.
  pause
  exit /b 1
)

echo [1/3] Устанавливаю зависимости...
call npm install
if errorlevel 1 goto fail

echo [2/3] Проверяю движок поиска...
call npm test
if errorlevel 1 goto fail

echo [3/3] Собираю установщик и portable-версию...
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npm run dist
if errorlevel 1 goto fail

echo.
echo Готово. Файлы лежат в папке dist:
dir /b dist\*.exe
start "" "%~dp0dist"
pause
exit /b 0

:fail
echo.
echo Сборка не удалась. Скопируйте текст ошибки выше и пришлите мне.
pause
exit /b 1
