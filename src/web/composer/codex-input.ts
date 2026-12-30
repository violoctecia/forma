import { btn, el, note } from "../ui/ui.ts";
import { query } from "../sessions/query.ts";
import type { Approval } from "../../shared/types.ts";
import "./codex-input.css";

// Keep answers in this panel only. In particular, secret fields never enter
// the main composer, local storage, session index or a message preview.
export function renderQuestions(panel: HTMLElement, item: Approval) {
  const questions = item.questions!;
  const selected = questions.map(() => new Set<string>());
  const answers = questions.map(() => "");
  let pos = 0;
  panel.ariaLabel = "Вопрос";
  async function finish(values: string[] | null) {
    for (const b of panel.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button,input"))
      b.disabled = true;
    try {
      await query({ action: "codex-answer", id: item.id, answers: values });
    } catch {
      if (panel.dataset.request !== item.id) return;
      note("Вопрос недоступен или соединение прервалось", false);
      for (const b of panel.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button,input"))
        b.disabled = false;
    }
  }
  function render() {
    panel.replaceChildren();
    const q = questions[pos],
      last = pos === questions.length - 1;
    const title = el("codex-question-title");
    const header = el("", "", "strong");
    header.textContent = q.header || "Вопрос";
    title.append(header);
    if (questions.length > 1) title.append(el("", pos + 1 + " из " + questions.length, "small"));
    const prompt = el("codex-question-prompt");
    prompt.textContent = q.question;
    const items = el("codex-question-items");
    const options: HTMLButtonElement[] = [];
    const input = document.createElement("input");
    input.type = q.secret ? "password" : "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 16000;
    input.placeholder = q.secret ? "Введите ответ" : q.options?.length ? "Свой ответ…" : "Ответ…";
    input.ariaLabel = "Ответ на вопрос";
    const actions = el("permission-actions");
    function step() {
      if (!answers[pos].trim()) return;
      if (last) return finish(answers);
      pos++;
      render();
    }
    const submit = btn(null, last ? "Ответить" : "Далее", step);
    submit.textContent = submit.ariaLabel;
    function update() {
      submit.disabled = !answers[pos].trim();
      for (const [i, button] of options.entries())
        button.ariaPressed = String(
          q.multiple
            ? selected[pos].has(q.options![i].label)
            : !input.value && answers[pos] === q.options![i].label,
        );
    }
    if (!q.secret)
      for (const option of q.options || []) {
        const choice = btn(
          null,
          option.label,
          () => {
            if (q.multiple) {
              const set = selected[pos];
              if (!set.delete(option.label)) set.add(option.label);
              answers[pos] = [...set, input.value.trim()].filter(Boolean).join(", ");
            } else {
              input.value = "";
              answers[pos] = option.label;
            }
            update();
          },
          "codex-option",
        );
        delete choice.dataset.tip;
        const name = el("", "", "span");
        name.textContent = option.label;
        choice.append(name);
        if (option.description && option.description !== option.label) {
          const detail = el("", "", "small");
          detail.textContent = option.description;
          choice.append(detail);
        }
        options.push(choice);
        items.append(choice);
      }
    if (!q.multiple && !q.options?.some((o) => o.label === answers[pos]))
      input.value = answers[pos];
    input.oninput = () => {
      answers[pos] = q.multiple
        ? [...selected[pos], input.value.trim()].filter(Boolean).join(", ")
        : input.value;
      update();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        step();
      }
    };
    const skip = btn(null, "Пропустить", () => finish(null));
    skip.textContent = "Пропустить";
    actions.append(skip);
    if (pos) {
      const back = btn(null, "Назад", () => {
        pos--;
        render();
      });
      back.textContent = "Назад";
      actions.append(back);
    }
    actions.append(submit);
    panel.append(title, prompt, items, input, actions);
    update();
  }
  render();
}
