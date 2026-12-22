; Необязательно: сборка настоящего установщика CNC-Plus-WPA-Setup.exe (мастер "Далее - Далее - Готово").
; Нужен бесплатный Inno Setup (https://jrsoftware.org/isinfo.php). Откройте этот файл в Inno Setup и нажмите "Compile".
; Чтобы установщик работал без интернета, положите распакованный Node.js для Windows в папку  installers\windows\node\
; (там должен лежать node.exe) - он будет вшит в установщик.
[Setup]
AppName=CNC Plus WPA
AppVersion=1.0
AppPublisher=CNC Plus WPA
DefaultDirName={localappdata}\CNC-Plus-WPA
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=output
OutputBaseFilename=CNC-Plus-WPA-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=CNC Plus WPA
SetupIconFile=..\..\icons\app.ico

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Files]
; программа (без данных, установщиков и служебных папок)
Source: "..\..\*"; DestDir: "{app}"; Excludes: "data\*,installers\*,docs\*,android\*,google\*,.git\*,node_modules\*,*.log,*.pid"; Flags: recursesubdirs createallsubdirs ignoreversion
; скрипты запуска и завершения установки
Source: "launchers\*"; DestDir: "{app}"; Flags: ignoreversion
; Node.js (если положили в installers\windows\node\)
Source: "node\*"; DestDir: "{app}\runtime\node"; Flags: recursesubdirs createallsubdirs ignoreversion skipifsourcedoesntexist

[Run]
; Если Node.js не вшит и не установлен в системе - скачать (скрипт сам решает), затем ярлыки, автозапуск, доступ, запуск
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\finish-setup.ps1"" -InstallDir ""{app}"""; Flags: runasoriginaluser waituntilterminated; StatusMsg: "Запускаю сервер и создаю ярлыки..."

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\uninstall.ps1"" -Silent"; Flags: runhidden waituntilterminated; RunOnceId: "CncPlusWpaCleanup"
