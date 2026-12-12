# Архитектурные решения

Записи фиксируют решения в порядке их принятия.
Актуальное устройство системы описывается в руководствах проекта.

| Номер    | Решение                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------ |
| ADR-0001 | [Среда разработки и проверка проекта](records/ADR-0001-development-toolchain.md)                                   |
| ADR-0002 | [Минимальные границы ядра и сборки приложения](records/ADR-0002-core-application-boundaries.md)                    |
| ADR-0003 | [Контролируемый источник первого голосового теста](records/ADR-0003-controlled-voice-smoke.md)                     |
| ADR-0004 | [Audius для ограниченного прогона музыкального источника](records/ADR-0004-audius-source-pilot.md)                 |
| ADR-0005 | [Изменение разрешений во время музыкального сеанса](records/ADR-0005-music-permission-lifecycle.md)                |
| ADR-0006 | [Веб-панель управления и постоянный жизненный цикл бота](records/ADR-0006-web-control-and-bot-runtime.md)          |
| ADR-0007 | [Безопасное проксирование OAuth callback](records/ADR-0007-safe-oauth-callback-proxy.md)                           |
| ADR-0008 | [Ограниченное управление воспроизведением через HTTP и SSE](records/ADR-0008-bounded-web-playback.md)              |
| ADR-0009 | [Представления плеера, очередь и мини-окно](records/ADR-0009-player-views-queue-and-mini-window.md)                |
| ADR-0010 | [Пауза и серверная позиция воспроизведения](records/ADR-0010-pause-and-server-position.md)                         |
| ADR-0011 | [Очередь и история в одном голосовом сеансе](records/ADR-0011-playback-queue-and-history.md)                       |
| ADR-0012 | [Визуализация по серверным аудиопризнакам](records/ADR-0012-audio-reactive-visualization.md)                       |
| ADR-0013 | [Ограниченная очередь анализа при опережении декодирования](records/ADR-0013-analysis-decode-ahead-queue.md)       |
| ADR-0014 | [Запуск выбранного трека при ручной навигации с паузы](records/ADR-0014-manual-navigation-starts-playback.md)      |
| ADR-0015 | [Коррелированная диагностика запуска и HTTP/SSE](records/ADR-0015-correlated-playback-diagnostics.md)              |
| ADR-0016 | [Воспроизводимые профили графики и аудиотракта](records/ADR-0016-reproducible-player-profiles.md)                  |
| ADR-0017 | [Единый стиль кода и проектные импорты](records/ADR-0017-code-style-and-source-aliases.md)                         |
| ADR-0018 | [Границы первого релиза](records/ADR-0018-link-playlist-release-scope.md)                                          |
| ADR-0019 | [Прогон источников плейлиста](records/ADR-0019-cross-catalog-source-probe.md)                                      |
| ADR-0020 | [Оценка метаданных записи](records/ADR-0020-recording-metadata-assessment.md)                                      |
| ADR-0021 | [Полный цикл контрольного плейлиста](records/ADR-0021-approved-playlist-audio-pilot.md)                            |
| ADR-0022 | [Предпросмотр плейлиста в веб-плеере](records/ADR-0022-web-playlist-preview.md)                                    |
| ADR-0023 | [Очередь на 150 следующих треков](records/ADR-0023-queue-capacity-150.md)                                          |
| ADR-0024 | [Атомарное добавление выбранных позиций плейлиста](records/ADR-0024-atomic-playlist-append.md)                     |
| ADR-0025 | [Запуск выбранного плейлиста без активного сеанса](records/ADR-0025-playlist-start-without-active-session.md)      |
| ADR-0026 | [Ограниченная пагинация плейлиста](records/ADR-0026-bounded-playlist-pagination.md)                                |
| ADR-0027 | [Прогон YouTube-источника и рабочая область плеера](records/ADR-0027-youtube-source-pilot-and-player-workspace.md) |
| ADR-0028 | [Стабильная рабочая область плеера](records/ADR-0028-stable-player-workspace.md)                                   |
| ADR-0029 | [YouTube-источник и закреплённый предпросмотр очереди](records/ADR-0029-youtube-web-source-and-frozen-previews.md) |
| ADR-0030 | [Ограниченные HTTP-порции и непрерывность YouTube-потока](records/ADR-0030-bounded-youtube-http-continuity.md)     |
| ADR-0031 | [Ограниченное HTTP-продолжение YouTube-аудио](records/ADR-0031-bounded-youtube-http-recovery.md)                   |
