import { createQuestionView } from "/info1-quiz-app/app/question-view.js?v=2026113002";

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

  return related;
}

function sampleQuestions(pool, limit) {
  const candidates = [...pool];
  const count = Math.min(limit, candidates.length);
  for (let index = 0; index < count; index += 1) {
    const swapIndex = index + Math.floor(Math.random() * (candidates.length - index));
    [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]];
  }
  return candidates.slice(0, count);
}

export function mountTermQuiz(card, tag, namespace = "") {
  const quizHeading = card.closest(".term-practice-section")?.querySelector("h2");
  const heading = card.querySelector("h3");
  const originalExplanation = card.querySelector(".answer-content .explanation p");
  const originalChoices = [...card.querySelectorAll(".choice-list > li")];
  const answerIndex = Number(card.dataset.answerIndex);
  if (!heading || !originalExplanation || !Number.isInteger(answerIndex) || !originalChoices[answerIndex]) return;
  const quizCount = Number(card.dataset.quizCount);
  const initialTotal = Number.isInteger(quizCount) && quizCount >= 1 && quizCount <= MAX_QUESTIONS
    ? quizCount : MAX_QUESTIONS;

  const authoredQuestion = {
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
  const authoredStem = [...heading.childNodes];
  const authoredExplanation = [...originalExplanation.childNodes];
  let questions = [authoredQuestion];
  let related = null;
  let index = 0;
  let score = 0;
  let answered = false;
  let loading = false;

  const progress = document.createElement("p");
  progress.className = "term-quiz-progress";
  progress.id = namespace + "term-quiz-progress";

  const view = createQuestionView(grade);
  if (namespace) {
    for (const node of view.content.querySelectorAll("[id]")) node.id = namespace + node.id;
  }
  view.stem.tabIndex = -1;
  view.stem.setAttribute("aria-describedby", progress.id);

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

  const questionPanel = document.createElement("div");
  questionPanel.append(progress, view.content, message, actions);

  const summary = document.createElement("section");
  summary.className = "term-quiz-summary";
  summary.hidden = true;
  const summaryScore = document.createElement("h3");
  summaryScore.id = namespace + "term-quiz-score";
  summaryScore.className = "term-quiz-score";
  summaryScore.tabIndex = -1;
  summary.setAttribute("aria-labelledby", summaryScore.id);
  const correctCount = document.createElement("span");
  const rate = document.createElement("span");
  rate.className = "term-quiz-rate";
  summaryScore.append(correctCount, " ", rate);

  const retryActions = document.createElement("div");
  retryActions.className = "quiz-actions";
  const retry = document.createElement("button");
  retry.className = "quiz-next term-quiz-retry";
  retry.type = "button";
  retry.textContent = "もう一度挑戦する";
  retryActions.append(retry);
  summary.append(summaryScore, retryActions);

  card.classList.replace("question-card", "quiz-question");
  card.setAttribute("aria-live", "polite");
  card.replaceChildren(questionPanel, summary);

  function updateProgress() {
    const total = related ? questions.length : initialTotal;
    progress.textContent = `（${index + 1}/${total}）`;
  }

  function updateNextAction() {
    actions.hidden = false;
    message.textContent = "";
    next.textContent = index === questions.length - 1 ? "結果を見る" : "次の問題";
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

      related = selectRelatedQuestions(data, tag, authoredQuestion.stem);
      questions = [authoredQuestion, ...sampleQuestions(related, MAX_QUESTIONS - 1)];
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
      explanationContent: question === authoredQuestion ? authoredExplanation : undefined,
    });

    if (related) {
      updateNextAction();
    } else {
      void loadRelatedQuestions();
    }
  }

  function renderQuestion() {
    answered = false;
    const question = questions[index];
    view.renderQuestion(question, question === authoredQuestion ? authoredStem : undefined);
    updateProgress();
    message.textContent = "";
    actions.hidden = true;
    next.textContent = "次の問題";
  }

  function focusQuiz(target) {
    target.focus({ preventScroll: true });
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (quizHeading ?? card).scrollIntoView({ block: "start", behavior: reduceMotion ? "instant" : "smooth" });
  }

  function showSummary() {
    correctCount.textContent = `${questions.length}問中${score}問正解`;
    rate.textContent = `${Math.round(score / questions.length * 100)}%`;
    questionPanel.hidden = true;
    summary.hidden = false;
    focusQuiz(summaryScore);
  }

  next.addEventListener("click", () => {
    if (!answered || loading || questionPanel.hidden) return;
    if (!related) {
      void loadRelatedQuestions();
      return;
    }
    if (index === questions.length - 1) {
      showSummary();
      return;
    }
    index += 1;
    renderQuestion();
    focusQuiz(view.stem);
  });

  retry.addEventListener("click", () => {
    if (summary.hidden) return;
    questions = sampleQuestions([authoredQuestion, ...related], MAX_QUESTIONS);
    index = 0;
    score = 0;
    summary.hidden = true;
    questionPanel.hidden = false;
    renderQuestion();
    focusQuiz(view.stem);
  });

  renderQuestion();
}

const card = document.querySelector("[data-term-quiz]");
const tag = document.querySelector('meta[name="study-atlas-term-tag"]')?.content.trim();
if (card && tag) mountTermQuiz(card, tag);
