# Локальная поставка FFmpeg

Музыкальный пилот Windows x64 использует FFmpeg `9.1-essentials_build-www.gyan.dev`.
Скрипт `scripts/setup-ffmpeg.ps1` загружает архив только по явному запуску `npm run setup:ffmpeg`.
Глобальные переменные, PATH и конфигурация системы не меняются.

| Артефакт | Значение |
| --- | --- |
| Архив | [ffmpeg-9.1-essentials_build.zip](https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip) |
| SHA-256 архива | `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd` |
| SHA-256 ffmpeg.exe | `ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07` |
| Путь после установки | `tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe` |
| Источник сборки | [Gyan release 9.1](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) |
| Исходники | [FFmpeg commit 74e4393595](https://github.com/FFmpeg/FFmpeg/commit/74e4393595) |

Опубликованная [контрольная сумма архива](https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip.sha256) проверена 2 декабря 2026 года.
Извлечённый исполняемый файл проверен отдельно; SHA-256 также проверяется перед созданием Discord-клиента.
Неожиданный бинарный файл не запускается.

По [описанию поставщика](https://www.gyan.dev/ffmpeg/builds/) статическая сборка распространяется под GPLv3.
Исходный архив и его файлы лицензии/документации остаются в локальном игнорируемом каталоге.
Бинарный файл не включается в Git или патч проекта.

Скрипт поддерживает `-ArchivePath` для уже полученного архива; та же контрольная сумма остаётся обязательной.
Этот режим использован при проверке установки в изолированной рабочей копии.
Удаление существующих каталогов скриптом не выполняется.
Другие ОС и иные сборки требуют отдельного изменения поставки и проверок.
