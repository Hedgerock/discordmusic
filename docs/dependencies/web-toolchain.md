# Инструменты первой веб-итерации

## Зафиксированные версии

| Пакет или инструмент | Версия | Назначение |
| --- | --- | --- |
| Next.js | `16.5.0` | Сборка, страница и локальное проксирование |
| React и React DOM | `19.3.1` | Настоящий runtime интерфейса |
| `@types/react` | `19.3.3` | Типы React |
| `@types/react-dom` | `19.3.0` | Типы React DOM |
| Playwright | `1.65.2` | Браузерная проверка из существующего Vitest |
| Chrome Headless Shell | `159.0.8154.6`, revision `1255` | Chromium-поставка, выбранная этой версией Playwright |

Node.js `24.23.0`, npm `11.21.3` и TypeScript `6.0.3` сохраняют прежнюю опорную среду.
Прямые пакеты зафиксированы в манифестах, зависимости — в единственном корневом `package-lock.json`.
Frontend имеет собственный `tsconfig.json` с `moduleResolution=bundler` и `jsx=react-jsx`; backend сохраняет NodeNext.
Webpack выбран явным параметром Next.js для первой архитектурной сборки и локального просмотра; отдельный Webpack-пакет не добавляется.

## Установка и артефакты

Штатная установка всего workspace выполняется командой `npm ci` из корня.
`npm run setup:web-tests` устанавливает только headless Chromium и необходимые Playwright-файлы в `tools/browsers/`.
Загрузка браузера не выполняется внутри `npm run check`.
Вспомогательная поставка FFmpeg внутри каталога браузера принадлежит Playwright; музыкальный путь сохраняет отдельно закреплённый FFmpeg 9.1.
Глобальные пакеты, системная установка браузера и изменение пользовательского профиля Chrome не требуются.

`.next/`, `next-env.d.ts`, `*.tsbuildinfo`, `.architecture/` и `tools/browsers/` исключены из Git.
Сгенерированный `next-env.d.ts` не является обязательным входом первой проверки типов: исходники и React-типы проверяются отдельной конфигурацией.
`build:web` и `web:dev` используют обычные правила окружения Next.js; автоматический тест строит отдельную копию без локальных `.env`.

## Источники

- [Публикация Next.js 16.5.0](https://www.npmjs.com/package/next/v/16.5.0).
- [Публикация React 19.3.1](https://www.npmjs.com/package/react/v/19.3.1).
- [Команды Next.js](https://nextjs.org/docs/app/api-reference/cli/next).
- [Поставка браузеров Playwright](https://playwright.dev/docs/browsers).
