// What the server says. It sends the English key, the page puts the words in.
export const server = {
  // Sending a message
  "The project folder is unavailable": "Папка проекта недоступна",
  "It's unclear which folder to work in. Open one with the button next to the “Projects” heading.":
    "Неизвестно, в какой папке работать. Открой её кнопкой рядом с заголовком «Проекты».",
  "This session is open in Claude Code. Close it in the terminal before sending from Forma.":
    "Сессия открыта в Claude Code. Закрой её в терминале перед отправкой из Forma.",
  "This chat is running in the background in Claude Code. Your message is still in the draft.":
    "Этот чат запущен в фоне Claude Code. Сообщение осталось в черновике.",
  "This session is read-only": "Сессия открыта только для чтения",
  "Wait until the Codex chat is free": "Дождись освобождения чата Codex",
  "This model doesn't accept images": "Модель не принимает изображения",
  "Could not find the linked chat. Choose the source again.":
    "Не удалось найти связанный чат. Выбери источник заново.",
  "The chat is open in Codex. Send through the queue after it updates.":
    "Чат открыт в Codex. Отправь через очередь после обновления.",
  "Could not identify the message. Select the quote again.":
    "Не удалось определить сообщение. Выдели цитату заново.",
  // Files, folders, voice and the terminal
  "There is no such folder": "Такой папки нет",
  "This is not a folder": "Это не папка",
  "This folder already exists": "Такая папка уже есть",
  "No access to this folder": "Нет доступа к этой папке",
  "You can't create a folder here": "Здесь нельзя создать папку",
  "Could not open the folder": "Не удалось открыть папку",
  "This folder name won't work": "Такое имя папки не подойдёт",
  "Enter the full path to the folder": "Нужен полный путь к папке",
  "Home folder": "Домашняя папка",
  Computer: "Компьютер",
  "Not a video: {name}": "Это не видео: {name}",
  "Videos can be up to 500 MB": "Видео — до 500 МБ",
  "You can attach up to 6 files": "Можно приложить до 6 файлов",
  "Add the video again": "Добавь видео заново",
  "Add the video again: {name}": "Добавь видео заново: {name}",
  "Not a PDF: {name}": "Это не PDF: {name}",
  "PDFs can be up to 12 MB in total": "Общий объём PDF — до 12 МБ",
  "Could not save the video": "Не удалось сохранить видео",
  "Could not download the voice input model. Check your internet connection":
    "Не удалось скачать модель для голосового ввода. Проверь интернет",
  "The voice input model was damaged during download. Try again":
    "Модель для голосового ввода скачалась с ошибкой. Попробуй ещё раз",
  "Unknown request": "Неизвестный запрос",
  Stopped: "Остановлено",
  "Timed out after 10 min": "Превышено время выполнения (10 мин)",
  "Output exceeded 512 KB": "Вывод превысил 512 КБ",
  "Could not start the shell": "Не удалось запустить оболочку",
  // Access and approvals
  "Ask for approval": "С подтверждением",
  "Project edits": "Правки проекта",
  "Auto review": "Автопроверка",
  "Full access": "Полный доступ",
  "Unknown access mode": "Неизвестный режим доступа",
  "Unknown Claude mode": "Неизвестный режим Claude",
  "The approval timed out. The action was declined.":
    "Время подтверждения истекло. Действие отклонено.",
  "Requests write access until the end of the session: {path}":
    "Запрошена запись до конца сеанса в {path}",
  "Allow file changes?": "Разрешить изменение файлов?",
  "Allow this Codex command?": "Разрешить команду Codex?",
  "Allow this Codex action?": "Разрешить действие Codex?",
  "Allow input to a running terminal?": "Разрешить ввод в запущенный терминал?",
  "Additional permissions until the end of the answer": "Дополнительные разрешения до конца ответа",
  "Subagent · {title}": "Субагент · {title}",
  "MCP request · {name}": "Запрос MCP · {name}",
  // Claude Code
  "Claude Code did not return a list of models": "Claude Code не вернул список моделей",
  "This Claude model is unavailable. Choose another model.":
    "Модель Claude недоступна. Выбери другую модель.",
  "This reasoning effort is unavailable for the selected Claude model.":
    "Этот уровень размышления недоступен для выбранной модели Claude.",
  "This speed is unavailable for the selected Claude model.":
    "Эта скорость недоступна для выбранной модели Claude.",
  "This branch is read-only.": "Эта ветка доступна только для чтения.",
  "Claude Code selected a different branch. Refresh the history before sending.":
    "Claude Code выбрал другую ветку. Обнови историю перед отправкой.",
  "Sign in to Claude Code with Claude.ai": "Войди в Claude Code через Claude.ai",
  "Claude Code opened a different chat": "Claude Code открыл другой чат",
  "Claude Code · MCP {name} needs you to sign in": "Claude Code · MCP {name} требует входа",
  "Claude Code · MCP {name} is unavailable": "Claude Code · MCP {name} недоступен",
  "Claude Code applied {actual} mode instead of {expected}":
    "Claude Code применил режим {actual} вместо {expected}",
  "Could not compact context in Claude Code.": "Не удалось сжать контекст в Claude Code.",
  "Claude Code did not confirm that context was compacted.":
    "Claude Code не подтвердил сжатие контекста.",
  "This chat is running in the background in Claude Code. Stop the background session to continue in Forma.":
    "Чат запущен в фоне Claude Code. Для продолжения в Forma останови фоновую сессию.",
  "Claude Code needs you to sign in again": "Claude Code требует повторного входа",
  "You've reached the Claude Code limit. Check when it resets.":
    "Лимит Claude Code исчерпан. Проверь время сброса.",
  "This chat is not open in a terminal. Close it where it is open.":
    "Этот чат открыт не в терминале. Закрой его там, где он открыт.",
  "Claude Code in the terminal is still busy. Wait until it finishes.":
    "Claude Code в терминале ещё занят. Дождись конца работы.",
  "Claude Code did not close. Type /exit in the terminal.":
    "Claude Code не закрылся. Введи /exit в терминале.",
  "Background task completed": "Фоновая задача завершена",
  "Background task failed": "Ошибка фоновой задачи",
  "Background task stopped": "Фоновая задача остановлена",
  "Background task interrupted": "Фоновая задача прервана",
  // Codex
  "The context window is full. Try /compact or open a new chat.":
    "Окно контекста заполнено. Попробуй /compact или открой новый чат.",
  "This Codex model is unavailable. Choose another one in the chat settings.":
    "Эта модель Codex недоступна. Выбери другую в настройках чата.",
  "You've reached the Codex limit. Check Usage.": "Лимит Codex исчерпан. Проверь Usage.",
  "You've reached the Codex limit. It resets {time}.": "Лимит Codex исчерпан. Сброс {time}.",
  "Check the model and the reasoning effort": "Проверь модель и уровень размышления",
  "You can attach up to 6 images": "Можно приложить до 6 изображений",
  "PNG, JPEG, WebP and GIF are supported": "Поддерживаются PNG, JPEG, WebP и GIF",
  "Invalid image format": "Неверный формат изображения",
  "Images can be up to 12 MB in total": "Общий объём изображений — до 12 МБ",
  "Codex repeated a page of the models": "Codex повторил страницу моделей",
  "Codex repeated a page of the queue": "Codex повторил страницу очереди",
  "Codex repeated a page of the history": "Codex повторил страницу истории",
  "Codex repeated a page of the chat list": "Codex повторил страницу списка чатов",
  "Codex repeated a page of the terminals": "Повтор страницы терминалов",
  "The list of terminals is unavailable": "Список терминалов недоступен",
  "Could not confirm the Codex mode": "Не удалось подтвердить режим Codex",
  "Invalid Forma session": "Неверная сессия Forma",
  "This command needs an idle Codex chat": "Команде нужен свободный чат Codex",
  "Codex closed the chat before the answer was finished": "Codex закрыл чат до завершения ответа",
  "Check the Codex queue settings": "Проверь настройки очереди Codex",
  "Codex opened a different session": "Codex открыл другую сессию",
  "The Codex history has changed. Wait for it to sync and send again.":
    "История Codex обновилась. Дождись синхронизации и отправь ещё раз.",
  "Could not create a session": "Не удалось создать сессию",
  "Codex returned a different answer. Check the chat history.":
    "Codex вернул другой ответ. Проверь историю чата.",
  "Codex · MCP {name} is unavailable. Check the connection and sign-in.":
    "Codex · MCP {name} недоступен. Проверь подключение и вход.",
  "Codex declined the action": "Codex отклонил действие",
  "Codex declined the action. {reason}": "Codex отклонил действие. {reason}",
  "Codex is retrying the request": "Codex повторяет запрос",
  "Codex is retrying the request · {attempt} of {total}":
    "Codex повторяет запрос · {attempt} из {total}",
  "Codex returned no text": "Codex не вернул текст",
  "Codex finished with an error": "Codex завершил работу с ошибкой",
  "Sign in to Codex with ChatGPT": "Войдите в Codex через ChatGPT",
  "The session is closed": "Сеанс закрыт",
  "The request is finished": "Запрос завершён",
  "Codex did not confirm the request. Check the history before sending again.":
    "Codex не подтвердил запрос. Проверь историю перед повторной отправкой.",
  "Codex took too long to respond": "Истекло время ожидания Codex",
  "Request canceled": "Запрос отменён",
  "Could not start Codex CLI": "Не удалось запустить Codex CLI",
  "Codex closed the connection": "Codex закрыл соединение",
  "The Codex session ended before the answer": "Сеанс Codex завершился раньше ответа",
  "Codex error": "Ошибка Codex",
  // The Codex queue
  Quote: "Цитата",
  Attachment: "Вложение",
  "The queue has already changed. Check it and try again.":
    "Очередь уже изменилась. Проверь её и повтори действие.",
  "The queue has changed. Check the first message.":
    "Очередь изменилась. Проверь первое сообщение.",
  "Codex has already recorded this message. Delete its copy from the queue.":
    "Codex уже записал это сообщение. Удали его копию из очереди.",
  "This message has already been sent to steer the answer.":
    "Для этого сообщения уже запрошена корректировка.",
  "Check the message text.": "Проверь текст сообщения.",
  "The order has changed.": "Порядок изменился.",
  "The answer has already changed. Check the queue.": "Ответ уже изменился. Проверь очередь.",
  "Could not confirm the steering. Check the history and the queue.":
    "Не удалось подтвердить корректировку. Проверь историю и очередь.",
  "The message has already left the queue.": "Сообщение уже покинуло очередь.",
  "Unknown action.": "Неизвестное действие.",
  "Could not confirm the queue. Check the chat in Codex before trying again.":
    "Не удалось подтвердить очередь. Проверь чат в Codex перед повтором.",
  // Chats and how an answer ended
  Untitled: "Без названия",
  Local: "Локальные",
  Image: "Изображение",
  "The session is unavailable. Refresh the chat list.": "Сессия недоступна. Обнови список чатов.",
  "Unavailable session": "Недоступная сессия",
  "Could not read the session history": "Не удалось прочитать историю сессии",
  "This chat can't be continued here": "Этот чат нельзя продолжить здесь",
  "Background tasks are still running in the terminal. Wait until they finish.":
    "В терминале ещё идут фоновые задачи. Дождись их завершения.",
  "Answer stopped": "Ответ остановлен",
  "Answer cut off": "Ответ оборвался",
  "Answer interrupted": "Ответ прерван",
  "Answer interrupted. Forma was closed or restarted":
    "Ответ прерван. Forma закрылась или перезапустилась",
  "Answer interrupted by an error": "Ответ прерван из-за ошибки",
  "Answer interrupted. {reason}": "Ответ прерван. {reason}",
  "The answer is already finished. Check the chat history.":
    "Ответ уже завершён. Проверь историю чата.",
  "The answer was interrupted. Check what has been done before trying again.":
    "Ответ прерван. Перед повтором проверь выполненные действия.",
  "The result of the request is unknown. Check the chat history before sending again.":
    "Результат запроса неизвестен. Проверь историю чата перед повторной отправкой.",
  "Review complete.": "Проверка завершена.",
  "Context compacted.": "Контекст сжат.",
  // Steps of an answer
  "Run a command": "Запуск команды",
  "Run tests": "Запуск тестов",
  "Build the project": "Сборка проекта",
  "Search the project": "Поиск в проекте",
  "Review changes": "Проверка изменений",
  "Read a file": "Чтение файла",
  "Read files": "Чтение файлов",
  "View a folder": "Просмотр папки",
  "Edit a file": "Изменение файла",
  "Edit {name}": "Изменение файла {name}",
  "Edit files": "Изменение файлов",
  "Search the web": "Поиск в интернете",
  "Read a web page": "Чтение страницы",
  Wait: "Ожидание",
  "View an image": "Просмотр изображения",
  "Create an image": "Создание изображения",
  "Use a subagent": "Работа с агентом",
  "Use the browser": "Работа в браузере",
  "Use a tool": "Вызов инструмента",
  Monitor: "Наблюдение",
  Plan: "План",
  "Command output": "Вывод команды",
  Changes: "Изменения",
  "Context compaction": "Сжатие контекста",
  "Context compacted": "Контекст сжат",
  "Context compaction stopped": "Сжатие контекста остановлено",
  "Could not compact context": "Не удалось сжать контекст",
  // What the agent is doing now
  Thinking: "Думаю",
  Continuing: "Продолжаю работу",
  Waiting: "Жду",
  "Making a plan": "Составляю план",
  "Running a command": "Выполняю команду",
  "Running an action": "Выполняю действие",
  "Running tests": "Запускаю тесты",
  "Building the project": "Собираю проект",
  "Searching the project": "Ищу в проекте",
  "Reading files": "Изучаю файлы",
  "Exploring the project structure": "Изучаю структуру проекта",
  "Making changes": "Вношу изменения",
  "Reviewing changes": "Проверяю изменения",
  "Watching for changes": "Отслеживаю изменения",
  "Reviewing the result": "Изучаю результат",
  "Reviewing the command output": "Изучаю результат команды",
  "Reviewing the search results": "Изучаю результаты поиска",
  "Checking the background task result": "Проверяю результат фоновой задачи",
  "Searching the web": "Ищу в интернете",
  "Reading a web page": "Читаю страницу",
  "Creating an image": "Создаю изображение",
  "Checking the image": "Проверяю изображение",
  "Looking at an image": "Рассматриваю изображение",
  "Working with a subagent": "Работаю с агентом",
  "Using the browser": "Работаю в браузере",
  "Using a tool": "Работаю с инструментом",
  "Compacting context": "Сжимаю контекст",
  "Retrying the request · {attempt}": "Повторяю запрос · {attempt}",
  // Background tasks
  Subagent: "Субагент",
  Terminal: "Терминал",
  "Explore the project": "Исследование проекта",
  Planning: "Планирование",
  "Code review": "Проверка кода",
  Deploy: "Деплой",
  "View logs": "Просмотр логов",
  Tests: "Тесты",
  Build: "Сборка",
  "Local server": "Локальный сервер",
} as const;
export const serverPlurals = {
  edits: {
    en: { one: "Edit {count} file", other: "Edit {count} files" },
    ru: { many: "Изменение файлов · {count}" },
  },
} as const;
