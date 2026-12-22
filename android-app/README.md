# CNC Plus WPA for Android

Нативная APK-обвязка открывает локальную копию интерфейса CNC Plus WPA в Android WebView.
Данные остаются на устройстве; для общей синхронизации в приложении укажите адрес CNC-сервера в той же Wi-Fi-сети.

## Сборка

Нужны Android SDK Platform 36, Build Tools и JDK 17.

```powershell
cd android-app
.\gradlew.bat assembleDebug
```

Готовый установочный файл: `app\build\outputs\apk\debug\app-debug.apk`.

Для распространения соберите подписанный `release` APK со своим keystore. Не публикуйте debug APK в Google Play.

## Обновление интерфейса

Веб-файлы копируются в `app/src/main/assets/`. После правок `index.html`, `js/`, `css/`, `icons/`, `sw.js` или `manifest.webmanifest` обновите эту папку перед сборкой APK.
