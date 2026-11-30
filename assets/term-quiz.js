import { createQuestionView, createQuizProgress } from "/info1-quiz-app/app/question-view.js?v=2026113002";

const QUESTION_DATA_URL = "/info1-quiz-app/data/questions/completed_questions.json";
const MAX_QUESTIONS = 5;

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
    if (!question.choices.some((choice) => choice.choice_id === question.answer_choice_id)) continue;

    seenStems.add(normalizedStem);
    related.push({
      ...question,
      stem,
      choices: question.choices.map((choice, index) => ({
        ...choice,
        displayLabel: String(choice.label ?? index),
      })),
    });
  }

  for (let index = related.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [related[index], related[swapIndex]] = [related[swapIndex], related[index]];
  }
  return related.slice(0, MAX_QUESTIONS - 1);
}

function mountQuiz(card, tag) {
  const quizHeading = card.closest(".term-practice-section")?.querySelector("h2");
  const heading = card.querySelector("h3");
  const originalExplanation = card.querySelector(".answer-content .explanation p");
  const originalChoices = [...card.querySelectorAll(".choice-list > li")];
  const answerIndex = Number(card.dataset.answerIndex);
  if (!heading || !originalExplanation || !Number.isInteger(answerIndex) || !originalChoices[answerIndex]) return;

  const firstQuestion = {
    stem: heading.textContent,
    answer_choice_id: String(answerIndex),
    source: card.querySelector(".term-question-source dd")?.textContent.trim(),
    choices: originalChoices.map((choice, index) => {
      const text = choice.querySelector("p");
      return {
        choice_id: String(index),
        displayLabel: choice.querySelector("span").textContent,
        text: text.textContent,
        content: [...text.childNodes],
      };
    }),
  };
  const firstStem = [...heading.childNodes];
  const firstExplanation = [...originalExplanation.childNodes];
  const questions = [firstQuestion];
  let index = 0;
  let score = 0;
  let answered = false;
  let loading = false;
  let relatedLoaded = false;

  const statusBar = document.createElement("section");
  statusBar.setAttribute("aria-label", "学習状況");
  const progress = createQuizProgress(statusBar);
  progress.text.id = "term-quiz-progress";
  card.before(statusBar);

  const view = createQuestionView(grade);
  view.stem.tabIndex = -1;
  view.stem.setAttribute("aria-describedby", progress.text.id);

  const message = document.createElement("p");
  message.className = "term-quiz-message";
  message.setAttribute("role", "status");
  const actions = document.createElement("div");
  actions.className = "quiz-actions";
  const next = document.createElement("button");
  next.className = "quiz-next";
  next.type = "button";
  next.textContent = "次の問題";
  actions.append(next);

  card.classList.replace("question-card", "quiz-question");
  card.setAttribute("aria-live", "polite");
  card.replaceChildren(view.content, message, actions);

  function updateProgress() {
    progress.text.textContent = relatedLoaded ? `${index + 1}/${questions.length}` : String(index + 1);
    progress.status.textContent = relatedLoaded && answered && index === questions.length - 1 ? "完了" : "挑戦中";
    progress.fill.style.width = relatedLoaded ? `${Math.round((index + Number(answered)) / questions.length * 100)}%` : "0%";
  }

  function updateNextAction() {
    const complete = index === questions.length - 1;
    message.textContent = complete ? `確認テスト完了。${questions.length}問中${score}問正解です。` : "";
    if (complete && document.activeElement === next) {
      message.tabIndex = -1;
      message.focus({ preventScroll: true });
    }
    actions.hidden = complete;
    next.textContent = "次の問題";
  }

  async function loadRelatedQuestions() {
    loading = true;
    actions.hidden = false;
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
      updateProgress();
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

  function grade(choiceId) {
    if (answered) return;
    answered = true;
    const question = questions[index];
    const selectedChoice = question.choices.find((choice) => choice.choice_id === choiceId);
    const correctChoice = question.choices.find((choice) => choice.choice_id === question.answer_choice_id);
    if (choiceId === question.answer_choice_id) score += 1;

    view.showResult(question, selectedChoice, correctChoice, {
      explanationContent: index === 0 ? firstExplanation : undefined,
    });

    if (relatedLoaded) {
      updateProgress();
      updateNextAction();
    } else {
      void loadRelatedQuestions();
    }
  }

  function renderQuestion() {
    answered = false;
    const question = questions[index];
    view.renderQuestion(question, index === 0 ? firstStem : undefined);
    updateProgress();
    message.textContent = "";
    actions.hidden = true;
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
    view.stem.focus({ preventScroll: true });
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (quizHeading ?? statusBar).scrollIntoView({ block: "start", behavior: reduceMotion ? "instant" : "smooth" });
  });

  renderQuestion();
}

const card = document.querySelector("[data-term-quiz]");
const tag = document.querySelector('meta[name="study-atlas-term-tag"]')?.content.trim();
if (card && tag) mountQuiz(card, tag);
