"""Assemble No.005 from the submitted HTML originals."""
from pathlib import Path

import mock_exam_005_q1
import mock_exam_005_q2a
import mock_exam_005_q2b
import mock_exam_005_q3
import mock_exam_005_q4
from mock_exam_assembly import build

OUT = Path(__file__).resolve().parents[1] / "mock-exams/exams/005/1"
SECTIONS = [
    ("q1", "第1問", 20, "Q1_005_problem.htm", "Q1_005_answers.htm", None, mock_exam_005_q1.make),
    ("q2a", "第2問A", 15, "Q2A_No005_problem.html", "Q2A_No005_answers.html", None, mock_exam_005_q2a.make),
    ("q2b", "第2問B", 15, "Q2B_005_problem_v1.3.0.html", "Q2B_005_answers_v1.3.0.html", '1.3.0', mock_exam_005_q2b.make),
    ("q3", "第3問", 25, "Q3_005_problem_v1.7.7.html", "Q3_005_solution_v1.7.7.html", '1.7.7', mock_exam_005_q3.make),
    ("q4", "第4問", 25, "Q4_005_problem_v3.2.5.html", "Q4_005_explanation_v3.2.5.html", '3.2.5', mock_exam_005_q4.make),
]

if __name__ == "__main__":
    build(OUT, SECTIONS)
