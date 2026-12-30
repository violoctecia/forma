// scripts/launch.ts
export const launcher = {
  "Port {port} is taken by another program. Close it and try again.":
    "Порт {port} занят другой программой. Закрой её и попробуй ещё раз.",
  "Forma did not start. Log: {log}": "Forma не запустилась. Журнал: {log}",
  "Forma is not running": "Forma не запущена",
  "Port {port} belongs to another program, leaving it alone":
    "Порт {port} занят другой программой, её не трогаю",
  "Forma did not stop, process {pid}": "Forma не остановилась, процесс {pid}",
  "Forma stopped": "Forma остановлена",
  "Forma is open: {address}": "Forma открыта: {address}",
  "Unknown command: {command}": "Неизвестная команда: {command}",
} as const;
