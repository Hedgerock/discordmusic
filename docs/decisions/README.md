# Архитектурные решения

[К оглавлению][navigation]

Записи фиксируют решения в порядке их принятия. Актуальное устройство системы
описывается в руководствах проекта.

- **Номер:** ADR-0001 **Решение:** [Среда разработки и проверка проекта][doc-1]

- **Номер:** ADR-0002 **Решение:** [Минимальные границы ядра и сборки
  приложения][doc-2]

- **Номер:** ADR-0003 **Решение:** [Контролируемый источник первого голосового
  теста][doc-3]

- **Номер:** ADR-0004 **Решение:** [Audius для ограниченного прогона
  музыкального источника][doc-4]

- **Номер:** ADR-0005 **Решение:** [Изменение разрешений во время музыкального
  сеанса][doc-5]

- **Номер:** ADR-0006 **Решение:** [Веб-панель управления и постоянный жизненный
  цикл бота][doc-6]

- **Номер:** ADR-0007 **Решение:** [Безопасное проксирование OAuth
  callback][doc-7]

- **Номер:** ADR-0008 **Решение:** [Ограниченное управление воспроизведением
  через HTTP и SSE][doc-8]

- **Номер:** ADR-0009 **Решение:** [Представления плеера, очередь и
  мини-окно][doc-9]

- **Номер:** ADR-0010 **Решение:** [Пауза и серверная позиция
  воспроизведения][doc-10]

- **Номер:** ADR-0011 **Решение:** [Очередь и история в одном голосовом
  сеансе][doc-11]

- **Номер:** ADR-0012 **Решение:** [Визуализация по серверным
  аудиопризнакам][doc-12]

- **Номер:** ADR-0013 **Решение:** [Ограниченная очередь анализа при опережении
  декодирования][doc-13]

- **Номер:** ADR-0014 **Решение:** [Запуск выбранного трека при ручной навигации
  с паузы][doc-14]

- **Номер:** ADR-0015 **Решение:** [Коррелированная диагностика запуска и
  HTTP/SSE][doc-15]

- **Номер:** ADR-0016 **Решение:** [Воспроизводимые профили графики и
  аудиотракта][doc-16]

- **Номер:** ADR-0017 **Решение:** [Единый стиль кода и проектные
  импорты][doc-17]

- **Номер:** ADR-0018 **Решение:** [Границы первого релиза][doc-18]

- **Номер:** ADR-0019 **Решение:** [Прогон источников плейлиста][doc-19]

- **Номер:** ADR-0020 **Решение:** [Оценка метаданных записи][doc-20]

- **Номер:** ADR-0021 **Решение:** [Полный цикл контрольного плейлиста][doc-21]

- **Номер:** ADR-0022 **Решение:** [Предпросмотр плейлиста в веб-плеере][doc-22]

- **Номер:** ADR-0023 **Решение:** [Очередь на 150 следующих треков][doc-23]

- **Номер:** ADR-0024 **Решение:** [Атомарное добавление выбранных позиций
  плейлиста][doc-24]

- **Номер:** ADR-0025 **Решение:** [Запуск выбранного плейлиста без активного
  сеанса][doc-25]

- **Номер:** ADR-0026 **Решение:** [Ограниченная пагинация плейлиста][doc-26]

- **Номер:** ADR-0027 **Решение:** [Прогон YouTube-источника и рабочая область
  плеера][doc-27]

- **Номер:** ADR-0028 **Решение:** [Стабильная рабочая область плеера][doc-28]

- **Номер:** ADR-0029 **Решение:** [YouTube-источник и закреплённый предпросмотр
  очереди][doc-29]

- **Номер:** ADR-0030 **Решение:** [Ограниченные HTTP-порции и непрерывность
  YouTube-потока][doc-30]

- **Номер:** ADR-0031 **Решение:** [Ограниченное HTTP-продолжение
  YouTube-аудио][doc-31]

[doc-1]: records/ADR-0001-development-toolchain.md
[doc-2]: records/ADR-0002-core-application-boundaries.md
[doc-3]: records/ADR-0003-controlled-voice-smoke.md
[doc-4]: records/ADR-0004-audius-source-pilot.md
[doc-5]: records/ADR-0005-music-permission-lifecycle.md
[doc-6]: records/ADR-0006-web-control-and-bot-runtime.md
[doc-7]: records/ADR-0007-safe-oauth-callback-proxy.md
[doc-8]: records/ADR-0008-bounded-web-playback.md
[doc-9]: records/ADR-0009-player-views-queue-and-mini-window.md
[doc-10]: records/ADR-0010-pause-and-server-position.md
[doc-11]: records/ADR-0011-playback-queue-and-history.md
[doc-12]: records/ADR-0012-audio-reactive-visualization.md
[doc-13]: records/ADR-0013-analysis-decode-ahead-queue.md
[doc-14]: records/ADR-0014-manual-navigation-starts-playback.md
[doc-15]: records/ADR-0015-correlated-playback-diagnostics.md
[doc-16]: records/ADR-0016-reproducible-player-profiles.md
[doc-17]: records/ADR-0017-code-style-and-source-aliases.md
[doc-18]: records/ADR-0018-link-playlist-release-scope.md
[doc-19]: records/ADR-0019-cross-catalog-source-probe.md
[doc-20]: records/ADR-0020-recording-metadata-assessment.md
[doc-21]: records/ADR-0021-approved-playlist-audio-pilot.md
[doc-22]: records/ADR-0022-web-playlist-preview.md
[doc-23]: records/ADR-0023-queue-capacity-150.md
[doc-24]: records/ADR-0024-atomic-playlist-append.md
[doc-25]: records/ADR-0025-playlist-start-without-active-session.md
[doc-26]: records/ADR-0026-bounded-playlist-pagination.md
[doc-27]: records/ADR-0027-youtube-source-pilot-and-player-workspace.md
[doc-28]: records/ADR-0028-stable-player-workspace.md
[doc-29]: records/ADR-0029-youtube-web-source-and-frozen-previews.md
[doc-30]: records/ADR-0030-bounded-youtube-http-continuity.md
[doc-31]: records/ADR-0031-bounded-youtube-http-recovery.md

- **Номер:** ADR-0032 **Решение:** [Стиль, размер и навигация
  документации][adr-0032]

[navigation]: ../README.md
[adr-0032]: records/ADR-0032-documentation-style-and-navigation.md

- **Номер:** ADR-0033 **Решение:** [Изложение технических результатов и
  редакционная история][adr-0033]

- **Номер:** ADR-0034 **Решение:** [Участники общей очереди и автоматическое
  добавление][adr-0034]

[adr-0034]: records/ADR-0034-shared-queue-contributors-and-import.md
[adr-0033]: records/ADR-0033-evidence-focused-documentation.md

- **Номер:** ADR-0035 **Решение:** [Проверка источника перед импортом и пропуск
  недоступных записей][source-review]

[source-review]: records/ADR-0035-source-verification-and-unavailable-entries.md

- **Номер:** ADR-0036 **Решение:** [Представление участника без служебных
  идентификаторов][contributor-presentation]

[contributor-presentation]: records/ADR-0036-contributor-presentation.md

- **Номер:** ADR-0037 **Решение:** [Фоновое добавление и рабочая
  панель][progressive]

[progressive]: records/ADR-0037-progressive-import-and-player-workspace.md

- [ADR-0038. Границы компонентов и обновлений плеера][player-boundaries]

[player-boundaries]: records/ADR-0038-player-component-boundaries.md

- [ADR-0039. Права локальной установки Windows][local-access]

[local-access]: records/ADR-0039-local-data-access.md

- [ADR-0040. Пересылка запросов API при потере связи][api-proxy]

[api-proxy]: records/ADR-0040-web-api-proxy.md
