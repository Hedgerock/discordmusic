# План развития

[К оглавлению][navigation]

В [плане открытой беты][beta] закрыты первые восемь этапов. На [этапе 9][data]
сверены [требования к документам и запуску][documents]. В итерации 9.1.1 прошло
приёмку переименование в HedgeRiff. Следующая задача — подготовить политику
конфиденциальности на русском и английском языках. Условия использования и
публикация обеих страниц вынесены в отдельные итерации.

На этапе 8 составлен [реестр данных][inventory]. Проверены [ограничения
окружения при воспроизведении][media], [сроки хранения данных][retention],
журналы и восстановление привязок из копии. Приёмку прошли [локальные права
доступа в Windows][local-access] и [обработка обрывов связи в Next.js][proxy].
Настройки площадки сверяются при развёртывании. Вход через Google для личного
радио отложен.

На этапе 7 прошли приёмку [восстановление связи с плеером][reconnect], локальный
монитор и [сводка квоты в личном профиле][profile]. При контрольном импорте
[оценка расхода][usage] совпала с приростом в Google Cloud. [Аудит
запросов][quota] описывает контрольные сценарии.

## Документы

- [Первый релиз: плейлист по ссылке и общая комната][entry-1]
- [Требования к документам и запуску открытой беты][documents]
- [Голосовая комната и настройка сервера перед бетой][beta-room]
- [Общий путь развития проекта][entry-2]
- [Подключённые платформы, личное радио и квота YouTube][youtube-accounts]
- [Треки и плейлисты YouTube Music][youtube-music]
- [Музыка по ссылкам YouTube Shorts][youtube-shorts]
- [Читаемая страница музыкальной комнаты][readability]

[beta]: first-release.md#до-запуска-беты
[data]: first-release.md#данные-и-условия-использования
[documents]: beta-documents.md
[proxy]: ../testing/results/2027-01-02-web-proxy.md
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
