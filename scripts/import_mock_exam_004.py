"""Assemble No.004 from the five independently authored sections in source/."""
from functools import partial
from pathlib import Path

import mock_exam_004_q1
import mock_exam_004_q2
import mock_exam_004_q3
import mock_exam_004_q4
from mock_exam_assembly import build as assemble

OUT = Path(__file__).resolve().parents[1] / "mock-exams/exams/004/1"
SECTIONS = [
    ("q1", "第1問", 20, "Q1_004_problem.htm", "Q1_004_answers.htm", "1.7.0", mock_exam_004_q1.make),
    ("q2a", "第2問A", 15, "Q2A_No004_problem.htm", "Q2A_No004_answers.htm", None, partial(mock_exam_004_q2.make, "q2a")),
    ("q2b", "第2問B", 15, "Q2B_004_problem_v1.2.7.html", "Q2B_004_answers_v1.2.7.html", "1.2.7", partial(mock_exam_004_q2.make, "q2b")),
    ("q3", "第3問", 25, "Q3_004_problem_v3.3.2.html", "Q3_004_solution_v3.3.2.html", "3.3.2", mock_exam_004_q3.make),
    ("q4", "第4問", 25, "Q4_004_problem_v3.4.6.html", "Q4_004_explanation_v3.4.6.html", "3.4.6", mock_exam_004_q4.make),
]


def build():
    assemble(OUT, SECTIONS, join_first=True)


if __name__ == "__main__":
    build()
