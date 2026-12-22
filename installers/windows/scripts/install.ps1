# Установка CNC Plus WPA на Windows: копирует программу, при необходимости скачивает Node.js,
# создаёт ярлыки и автозапуск, открывает доступ другим устройствам и запускает сервер.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'      # без полосы загрузки (иначе скачивание в PowerShell 5.1 очень медленное)
$NodeMajor = 24                                # какую версию Node.js скачивать (поддерживаемая LTS-ветка)

function Say([string]$t, [string]$c) { if ($c) { Write-Host $t -ForegroundColor $c } else { Write-Host $t } }
function Test-NodeOk {
  try { $v = & node -v 2>$null; if ($v -match '^v(\d+)') { return ([int]$Matches[1] -ge 18) } } catch { }
  return $false
}

try {
  Say '=== Установка CNC Plus WPA ===' 'Cyan'
  $src = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path          # папка программы (где index.html)
  $dst = Join-Path $env:LOCALAPPDATA 'CNC-Plus-WPA'
  if (-not (Test-Path (Join-Path $src 'index.html'))) {
    throw 'Установщик нужно запускать из распакованной папки программы. Распакуйте архив (правый клик - "Извлечь всё") и откройте Install.bat оттуда.'
  }
  if ([Environment]::OSVersion.Version.Major -lt 10) { Say 'Внимание: рекомендуется Windows 10 или новее.' 'Yellow' }

  # 1. Останавливаем прежнюю версию (если обновляем)
  if (Test-Path (Join-Path $dst 'stop.bat')) {
    Say '1/5  Останавливаю прежнюю версию...'
    & (Join-Path $dst 'stop.bat') | Out-Null
    Start-Sleep -Seconds 2
  }

  # 2. Копируем программу (данные прежней установки не трогаем)
  Say '2/5  Копирую файлы...'
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  $null = robocopy $src $dst /E /XD data node_modules .git installers docs android google /XF *.log *.pid /NFL /NDL /NJH /NJS /NP
  if ($LASTEXITCODE -ge 8) { throw "Не удалось скопировать файлы (код $LASTEXITCODE). Закройте программу и повторите." }
  Copy-Item -Path (Join-Path $PSScriptRoot '..\launchers\*') -Destination $dst -Force
  Say "     Установлено в: $dst" 'DarkGray'

  # 3. Node.js (движок, на котором работает сервер)
  Say '3/5  Проверяю Node.js...'
  $portable = Join-Path $dst 'runtime\node\node.exe'
  if (Test-Path $portable) {
    Say '     Node.js уже есть в папке программы.' 'DarkGray'
  } elseif (Test-NodeOk) {
    Say '     Найден Node.js, установленный в системе.' 'DarkGray'
  } else {
    $zip = $null
    $offline = Join-Path $PSScriptRoot '..\node-win-x64.zip'               # необязательно: архив Node.js рядом с установщиком (для ПК без интернета)
    $tmpZip = $null
    if (Test-Path $offline) {
      Say '     Нашёл node-win-x64.zip рядом с установщиком - использую его.'
      $zip = (Resolve-Path $offline).Path
    } else {
      Say '     Скачиваю Node.js (около 30 МБ), подождите...'
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $base = "https://nodejs.org/dist/latest-v$NodeMajor.x"
      $sums = (Invoke-WebRequest -UseBasicParsing -Uri "$base/SHASUMS256.txt").Content
      $line = ($sums -split "`n" | Where-Object { $_ -match 'node-v[\d\.]+-win-x64\.zip\s*$' } | Select-Object -First 1)
      if (-not $line) { throw 'Не удалось определить файл Node.js для Windows. Проверьте интернет и повторите.' }
      $parts = $line.Trim() -split '\s+'
      $hash = $parts[0]; $file = $parts[1]
      $tmpZip = Join-Path $env:TEMP $file
      Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -OutFile $tmpZip
      $real = (Get-FileHash -Path $tmpZip -Algorithm SHA256).Hash
      if ($real -ne $hash) { throw 'Скачанный файл Node.js повреждён (не совпала контрольная сумма). Повторите установку.' }
      $zip = $tmpZip
    }
    $tmpDir = Join-Path $env:TEMP ('cnc-node-' + [guid]::NewGuid().ToString('N'))
    Expand-Archive -Path $zip -DestinationPath $tmpDir -Force
    $inner = Get-ChildItem -Path $tmpDir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'node.exe') } | Select-Object -First 1
    if (-not $inner) { throw 'В архиве Node.js не найден node.exe.' }
    New-Item -ItemType Directory -Force -Path (Join-Path $dst 'runtime') | Out-Null
    if (Test-Path (Join-Path $dst 'runtime\node')) { Remove-Item -Recurse -Force (Join-Path $dst 'runtime\node') }
    Move-Item -Path $inner.FullName -Destination (Join-Path $dst 'runtime\node')
    Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue
    if ($tmpZip) { Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue }
    Say '     Node.js установлен (внутри папки программы, система не изменена).' 'DarkGray'
  }

  # 4-5. Ярлыки, автозапуск, доступ для других устройств, запуск
  & (Join-Path $dst 'finish-setup.ps1') -InstallDir $dst
}
catch {
  Write-Host ''
  Write-Host ('ОШИБКА: ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host ''
  Write-Host 'Установка не завершена. Сделайте фото или скриншот этого окна и отправьте разработчику.' -ForegroundColor Yellow
  Read-Host 'Нажмите Enter, чтобы закрыть окно' | Out-Null
  exit 1
}
Write-Host ''
Read-Host 'Готово. Нажмите Enter, чтобы закрыть окно' | Out-Null
exit 0
