(() => {
  "use strict";

  const QUESTION_DATA_URL = "/info1-quiz-app/data/questions/completed_questions.json";

  function element(tag, className, text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text;
    return node;
  }

  function normalizeStem(stem) {
    return stem.replace(/\s+/g, "").replaceAll("，", "、");
  }

  function selectRelatedQuestions(questions, tag, firstStem) {
    const seenStems = new Set([normalizeStem(firstStem)]);
    const related = [];
    for (const question of questions) {
      if (!Array.isArray(question?.tags) || !question.tags.includes(tag)) continue;
      const stem = String(question.stem ?? "").trim();
      const normalizedStem = normalizeStem(stem);
      if (!normalizedStem || seenStems.has(normalizedStem) || !Array.isArray(question.choices)) continue;

      const answerIndex = question.choices.findIndex((choice) => choice.choice_id === question.answer_choice_id);
      if (answerIndex < 0) continue;

      seenStems.add(normalizedStem);
      related.push({
        stem,
        answerIndex,
        choices: question.choices.map((choice, index) => ({
          label: String(choice.label ?? index),
          content: [String(choice.text ?? "")],
          explanation: String(choice.explanation ?? "").trim(),
        })),
        explanation: String(question.explanation ?? "").trim(),
        source: formatSource(question),
      });
    }

    for (let index = related.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [related[index], related[swapIndex]] = [related[swapIndex], related[index]];
    }
    return related;
  }

  function formatSource(question) {
    const source = String(question.source_display ?? "").trim();
    if (!source) return "";
    if (question["改題"]) return `${source}（改題）`;
    return /^(大学入学)?共通テスト/.test(source) ? `${source}（抜粋）` : source;
  }

  function renderRelatedAnswer(container, question, selectedIndex) {
    const correctChoice = question.choices[question.answerIndex];
    const correct = element("p", "correct-answer");
    const correctText = element("strong");
    correctText.append(`${correctChoice.label}．`, ...correctChoice.content);
    correct.append(element("span", "", "正答"), correctText);

    const explanation = element("div", "explanation term-quiz-explanation");
    explanation.append(element("h4", "", "解説"));
    if (question.explanation) explanation.append(element("p", "", question.explanation));

    const selectedReason = question.choices[selectedIndex].explanation;
    if (selectedIndex !== question.answerIndex && selectedReason && selectedReason !== question.explanation) {
      explanation.append(element("p", "", `選んだ選択肢：${selectedReason}`));
    }
    if (correctChoice.explanation && correctChoice.explanation !== question.explanation) {
      explanation.append(element("p", "", `正答の理由：${correctChoice.explanation}`));
    }

    container.replaceChildren(correct, explanation);
    if (question.source) {
      const source = element("dl", "term-question-source");
      source.append(element("dt", "", "出典"), element("dd", "", question.source));
      container.append(source);
    }
  }

  function mountQuiz(card, tag) {
    const heading = card.querySelector("h3");
    const originalAnswer = card.querySelector(".answer-content");
    const originalChoices = [...card.querySelectorAll(".choice-list > li")];
    const answerIndex = Number(card.dataset.answerIndex);
    if (!heading || !originalAnswer || !Number.isInteger(answerIndex) || !originalChoices[answerIndex]) return;

    const firstQuestion = {
      stem: heading.textContent,
      answerIndex,
      choices: originalChoices.map((choice) => ({
        label: choice.querySelector("span").textContent,
        content: [...choice.querySelector("p").childNodes],
      })),
    };
    const questions = [firstQuestion];
    let index = 0;
    let score = 0;
    let answered = false;
    let loading = false;
    let relatedLoaded = false;

    const position = element("p", "term-quiz-position");
    position.id = "term-quiz-position";
    heading.tabIndex = -1;
    heading.setAttribute("aria-describedby", position.id);

    const choices = element("ol", "term-quiz-choices");
    const verdict = element("p", "term-quiz-verdict");
    verdict.setAttribute("role", "status");
    const answer = element("div", "term-quiz-answer");
    const message = element("p", "term-quiz-message");
    message.setAttribute("role", "status");
    const next = element("button", "button button-primary term-quiz-next", "次の問題");
    next.type = "button";
    card.classList.add("is-interactive");
    card.replaceChildren(position, heading, choices, verdict, answer, message, next);

    function updatePosition() {
      const total = relatedLoaded ? ` / 全${questions.length}問` : "";
      position.textContent = `第${index + 1}問${total}`;
    }

    function updateNextAction() {
      const complete = index === questions.length - 1;
      if (complete && document.activeElement === next) {
        message.tabIndex = -1;
        message.focus({ preventScroll: true });
      }
      next.hidden = complete;
      next.textContent = "次の問題";
      message.textContent = complete ? `確認テスト完了。${questions.length}問中${score}問正解です。` : "";
    }

    async function loadRelatedQuestions() {
      loading = true;
      next.hidden = false;
      next.textContent = "次の問題";
      next.setAttribute("aria-disabled", "true");
      message.textContent = "関連する問題を読み込んでいます…";
      try {
        const response = await fetch(QUESTION_DATA_URL, { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!Array.isArray(data)) throw new TypeError("問題データの形式が正しくありません。");

        questions.push(...selectRelatedQuestions(data, tag, firstQuestion.stem));
        relatedLoaded = true;
        updatePosition();
        updateNextAction();
      } catch (error) {
        console.error("確認テストの問題を読み込めませんでした。", error);
        message.textContent = "関連する問題を読み込めませんでした。";
        next.textContent = "もう一度読み込む";
      } finally {
        loading = false;
        next.removeAttribute("aria-disabled");
      }
    }

    function grade(selectedIndex) {
      if (answered) return;
      answered = true;
      const question = questions[index];
      const isCorrect = selectedIndex === question.answerIndex;
      if (isCorrect) score += 1;

      choices.querySelectorAll("button").forEach((button, choiceIndex) => {
        const selected = choiceIndex === selectedIndex;
        const correct = choiceIndex === question.answerIndex;
        button.setAttribute("aria-disabled", "true");
        button.tabIndex = selected ? 0 : -1;
        if (selected || correct) {
          button.classList.add(correct ? "is-correct" : "is-incorrect");
          const label = correct ? (selected ? "選択・正解" : "正解") : "選択";
          button.append(element("span", "term-quiz-choice-mark", label));
        }
      });

      verdict.classList.add(isCorrect ? "is-correct" : "is-incorrect");
      verdict.textContent = isCorrect ? "正解" : "不正解";
      if (index === 0) {
        answer.replaceChildren(...originalAnswer.childNodes);
      } else {
        renderRelatedAnswer(answer, question, selectedIndex);
      }

      if (relatedLoaded) {
        updateNextAction();
      } else {
        void loadRelatedQuestions();
      }
    }

    function renderQuestion() {
      const question = questions[index];
      answered = false;
      updatePosition();
      if (index > 0) heading.textContent = question.stem;
      verdict.textContent = "";
      verdict.classList.remove("is-correct", "is-incorrect");
      answer.replaceChildren();
      message.textContent = "";
      next.hidden = true;

      choices.replaceChildren(...question.choices.map((choice, choiceIndex) => {
        const item = element("li");
        const button = element("button", "term-quiz-choice");
        button.type = "button";
        const text = element("span", "term-quiz-choice-text");
        text.append(...choice.content);
        button.append(element("span", "term-quiz-choice-label", choice.label), text);
        button.addEventListener("click", () => grade(choiceIndex));
        item.append(button);
        return item;
      }));
    }

    next.addEventListener("click", () => {
      if (!answered || loading) return;
      if (!relatedLoaded) {
        void loadRelatedQuestions();
        return;
      }
      if (index + 1 >= questions.length) return;
      index += 1;
      renderQuestion();
      heading.focus({ preventScroll: true });
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({ block: "start", behavior: reduceMotion ? "instant" : "smooth" });
    });

    renderQuestion();
  }

  const card = document.querySelector("[data-term-quiz]");
  const tag = document.querySelector('meta[name="study-atlas-term-tag"]')?.content.trim();
  if (card && tag) mountQuiz(card, tag);
})();
