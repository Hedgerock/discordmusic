# Проверка доступа, журналов и копий на Windows

[К оглавлению][navigation]

1 января 2027 года для [итерации 8.2.3][plan] проверена версия `8db1c28`.
Сверены команды запуска и локальные разрешения. Для проверки обработки данных
использовались изолированная копия проекта, фиктивные значения и локальные
замены внешних сервисов. [Площадка беты][deployment] пока не выбрана.

## Права на файлы

В локальной среде на каталоге проекта, файлах настроек, базе привязок и
проверенных файлах мониторинга обнаружены унаследованные разрешения на чтение
для группы `Users` и изменение для `Authenticated Users`. Исследованы только
списки разрешений. Значения настроек, рабочие записи SQLite и содержимое
журналов не считывались.

Этот результат показывает наличие широких разрешений. Фактический доступ из
других учётных записей и обращения к файлам не проверялись. Для размещения
сервиса требуется ограничить доступ к каталогу и файлам с учётом ролей процессов
и сопровождения. Права на исходном компьютере не менялись.

## Проверки в отдельной копии

Сборка backend и 235 тестов в 15 файлах прошли успешно. Проверены вход,
настройки серверов, окружение программ, журналы, метрики и оповещения. В
[браузерном наборе][browser] отдельно прошли два выбранных сценария. При
выключенной диагностике в консоли браузера отсутствовали проверяемые значения
сеанса и трека. При недоступном backend тестовый код возврата Discord не попал в
вывод сервера разработки.

### Отказ при пересылке запроса

В отдельном прогоне производственной сборки Next.js тестовый HTTP-сервер
принимал соединение и обрывал его без ответа. Использовались вымышленные ID, код
входа, `state` и cookie. Проверялся вывод веб-процесса.

- [Обработчик возврата Discord][callback] перенаправил браузер на
  `/?auth=unavailable` с кодом 303.
- При запросе состояния плеера и подписке на события получен HTTP 500. В выводе
  обоих запросов обнаружен ID сервера. Для подписки с параметром `diagnostic`
  выведен также UUID запроса.
- Проверяемые значения cookie, кода входа, `state` и ключей в выводе трёх
  запросов не обнаружены. При подключении сбора ошибок требуется отдельная
  проверка сохранённых записей на стороне получателя.

### Очистка журналов и восстановление

1. Во временном каталоге созданы текущий и предыдущий файлы за каждую из трёх
   дат. При [очистке][logs] на 1 января 2027 года удалены оба файла за 25
   декабря. Файлы за 26 декабря и 1 января сохранены. При повторной очистке на 1
   февраля суточных файлов не осталось. Снимок метрик и журнал монитора
   сохранились.
2. В [тестовой базе][storage] записаны две привязки. После закрытия базы сделана
   копия. Одна привязка удалена из исходной базы. При открытии старой копии в
   отдельном каталоге снова прочитаны обе пары. После повторного удаления
   подтверждено сохранение только второй пары. Тестовые файлы удалены.

## Повторная проверка разрешений

Из корня проекта в Windows PowerShell проверяются записи `Allow` для трёх [групп
Windows][groups] — `Everyone`, `Authenticated Users` и `Users`. Сценарий читает
метаданные и выводит только относительный путь и результат. Данные файлов и
имена локальных учётных записей не выводятся.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $groups = 'S-1-1-0', 'S-1-5-11', 'S-1-5-32-545'
    $inheritOnly = [System.Security.AccessControl.PropagationFlags]::InheritOnly
    $change = [System.Security.AccessControl.FileSystemRights](
        'WriteData,AppendData,DeleteSubdirectoriesAndFiles,Delete,' +
        'WriteAttributes,WriteExtendedAttributes,ChangePermissions,TakeOwnership'
    )
    $paths = '.', '.env', '.env.monitor', 'data', 'data/guild-settings.sqlite',
        'logs', 'logs/backend', 'logs/backend/metrics.json',
        'logs/monitor.jsonl', 'logs/monitor.previous.jsonl'
    $skip = @()
    foreach ($path in $paths) {
        if ($skip | Where-Object { $_ -eq '.' -or $path.StartsWith("$_/") }) {
            "$path SKIPPED"
            continue
        }
        try {
            $item = Get-Item -LiteralPath $path -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                $skip += $path
                "$path LINK"
                continue
            }
            $acl = Get-Acl -LiteralPath $path
            $sid = [System.Security.Principal.SecurityIdentifier]
            $rules = $acl.GetAccessRules($true, $true, $sid)
            $broad = @($rules | Where-Object {
                $_.AccessControlType -eq 'Allow' -and
                $_.IdentityReference.Value -in $groups -and
                -not ($_.PropagationFlags -band $inheritOnly)
            })
            $read = @($broad | Where-Object { $_.FileSystemRights -band 'ReadData' })
            $write = @($broad | Where-Object { $_.FileSystemRights -band $change })
            "$path read=$($read.Count) change=$($write.Count)"
        } catch [System.Management.Automation.ItemNotFoundException] {
            $skip += $path
            "$path MISSING"
        } catch {
            $skip += $path
            "$path UNKNOWN"
        }
    }
}
```

`read` и `change` показывают число подходящих разрешающих записей для чтения
данных и изменения. При ненулевом результате проверяются источник наследования и
необходимость доступа. Нулевые значения не подтверждают изоляцию. Сценарий не
рассчитывает [эффективные права][access], не проверяет другие группы,
родительские каталоги вне проекта или каждый суточный файл.

`MISSING` означает отсутствие объекта, например предыдущего журнала до первой
ротации. Для ссылок и пропущенных вложенных путей выводятся `LINK` и `SKIPPED`.
При `UNKNOWN` получить сведения не удалось. Для этих случаев нужна отдельная
проверка используемого пути.

## Что осталось проверить

Для выбранной площадки остаётся [сверка настроек][checklist]. До передачи
журналов требуется исключить параметры входа и идентификаторы из сохраняемого
вывода. После ограничения доступа повторно проверяются фактические права
служебной учётной записи и отсутствие лишнего доступа из обычной учётной записи.
Для проверки достаточно временных файлов с тестовыми данными.

[navigation]: README.md
[plan]: ../../roadmap/first-release.md#данные-и-условия-использования
[deployment]: ../../architecture/data-deployment.md
[browser]: ../../../tests/integration/web-architecture-smoke.test.ts
[callback]: ../../../apps/web/src/server/auth-callback.ts
[logs]: ../../../src/adapters/diagnostics/backend-log-files.ts
[storage]: ../../../src/adapters/settings/guild-settings.ts
[groups]:
  https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-security-identifiers
[access]:
  https://learn.microsoft.com/en-us/windows/win32/secauthz/how-dacls-control-access-to-an-object
[checklist]: ../../architecture/data-deployment.md#сверка-на-выбранной-площадке
