import { BadRequestException } from '@nestjs/common';
import type { JobQuestion, ScreeningQuestionType } from '@prisma/client';

/** What lands in `Candidate.screeningAnswers` — the question as it read at
 * apply time plus the answer, so the record survives the job's questions
 * being edited or removed later. */
export type ScreeningAnswer = {
  questionId: string;
  prompt: string;
  type: ScreeningQuestionType;
  answer: string;
};

type QuestionFields = Pick<JobQuestion, 'id' | 'prompt' | 'type' | 'options' | 'required'>;

/**
 * Checks a candidate's answers against the job's own questions and returns
 * them in question order. Rejects an answer to a question the job doesn't
 * have, a missing answer to a required one, and an answer of the wrong shape
 * for its type. An optional question left blank is simply left out.
 */
export function checkScreeningAnswers(
  questions: QuestionFields[],
  answers: { questionId: string; answer: string }[],
): ScreeningAnswer[] {
  const byId = new Map(answers.map((entry) => [entry.questionId, entry.answer.trim()]));
  const known = new Set(questions.map((question) => question.id));
  if (answers.some((entry) => !known.has(entry.questionId))) {
    throw new BadRequestException('An answer refers to a question this job does not ask.');
  }

  const result: ScreeningAnswer[] = [];
  for (const question of questions) {
    const answer = byId.get(question.id) ?? '';
    if (!answer) {
      if (question.required) throw new BadRequestException(`Please answer: ${question.prompt}`);
      continue;
    }
    if (!isValidAnswer(question, answer)) {
      throw new BadRequestException(`That answer doesn't fit the question: ${question.prompt}`);
    }
    result.push({ questionId: question.id, prompt: question.prompt, type: question.type, answer });
  }
  return result;
}

function isValidAnswer(question: QuestionFields, answer: string): boolean {
  switch (question.type) {
    case 'NUMBER': {
      // Years of experience, expected salary — never negative, decimals fine.
      const value = Number(answer);
      return /^\d+(\.\d+)?$/.test(answer) && Number.isFinite(value);
    }
    case 'YES_NO':
      return answer === 'Yes' || answer === 'No';
    case 'CHOICE':
      return question.options.includes(answer);
    case 'TEXT':
      return true;
  }
}
