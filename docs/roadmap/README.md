# План развития

[К оглавлению][navigation]

В [плане ограниченной беты][beta] закрыты первые семь этапов. На этапе 8
составлен [реестр данных][inventory]. Проверены [ограничения окружения при
воспроизведении][media] и [сроки хранения данных][retention].

После проверки журналов и восстановления привязок из копии прошли приёмку
[локальные права доступа в Windows][local-access]. В [итерации 8.2.5][data]
проверяется вывод [обработчика API][proxy] при обрыве связи с backend. Настройки
площадки сверяются при развёртывании. Вход через Google для личного радио
отложен.

На этапе 7 прошли приёмку [восстановление связи с плеером][reconnect], локальный
монитор и [сводка квоты в личном профиле][profile]. При контрольном импорте
[оценка расхода][usage] совпала с приростом в Google Cloud. [Аудит
запросов][quota] описывает контрольные сценарии.

## Документы

- [Первый релиз: плейлист по ссылке и общая комната][entry-1]
- [Голосовая комната и настройка сервера перед бетой][beta-room]
- [Общий путь развития проекта][entry-2]
- [Подключённые платформы, личное радио и квота YouTube][youtube-accounts]
- [Треки и плейлисты YouTube Music][youtube-music]
- [Музыка по ссылкам YouTube Shorts][youtube-shorts]
- [Читаемая страница музыкальной комнаты][readability]

[beta]: first-release.md#до-запуска-беты
[data]: first-release.md#данные-и-условия-использования
[proxy]: ../decisions/records/ADR-0040-web-api-proxy.md
[local-access]: ../testing/results/2027-01-01-local-access.md
[inventory]: ../architecture/data-inventory.md
[media]: ../testing/results/2027-01-01-media-environment.md
[retention]: ../testing/results/2027-01-01-data-retention.md
[profile]: ../testing/results/2027-01-01-youtube-quota-profile.md
[reconnect]: ../testing/results/2026-12-31-playback-recheck.md
[quota]: ../testing/results/2026-12-31-youtube-quota.md
[usage]: ../testing/results/2026-12-31-youtube-usage-acceptance.md
[entry-1]: first-release.md
[beta-room]: beta-room.md
[entry-2]: general-roadmap.md
[navigation]: ../README.md
[youtube-accounts]: youtube-accounts-and-quota.md
[youtube-music]: youtube-music.md
[youtube-shorts]: youtube-shorts.md
[readability]: readable-workspace.md
