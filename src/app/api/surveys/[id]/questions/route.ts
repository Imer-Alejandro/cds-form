import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyJWT, canEditSurvey, isAllowedOrigin } from "@/lib/auth";

async function authorizeSurvey(request: NextRequest, surveyId: string) {
  const sessionCookie = request.cookies.get("sdc_session")?.value;
  const session = sessionCookie ? await verifyJWT(sessionCookie) : null;
  if (!session) return { authorized: false, status: 401, error: "No autorizado" };

  const survey = await prisma.survey.findUnique({
    where: { id: surveyId },
    include: { accessGrants: { where: { userId: session.userId } } },
  });
  if (!survey) return { authorized: false, status: 404, error: "Encuesta no encontrada" };

  if (!canEditSurvey(session, survey)) {
    return { authorized: false, status: 403, error: "No autorizado" };
  }

  return { authorized: true, survey } as const;
}

async function csrfGuard(request: NextRequest) {
  return isAllowedOrigin(request);
}

// POST /api/surveys/[id]/questions - Add a question to survey
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await csrfGuard(request))) {
      return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json();
    const { title, description, type, required, options, minValue, maxValue, minLabel, maxLabel } =
      body;

    if (!title || !type) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    const auth = await authorizeSurvey(request, id);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const lastQuestion = await prisma.question.findFirst({
      where: { surveyId: id },
      orderBy: { order: "desc" },
    });

    const nextOrder = (lastQuestion?.order || 0) + 1;

    const question = await prisma.question.create({
      data: {
        surveyId: id,
        title,
        description: description || null,
        type,
        required: required ?? true,
        order: nextOrder,
        options: Array.isArray(options) ? JSON.stringify(options) : null,
        minValue: minValue ?? null,
        maxValue: maxValue ?? null,
        minLabel: minLabel || null,
        maxLabel: maxLabel || null,
      },
    });

    return NextResponse.json(question, { status: 201 });
  } catch (error) {
    console.error("Error creating question:", error);
    return NextResponse.json(
      { error: "Failed to create question" },
      { status: 500 }
    );
  }
}

// GET /api/surveys/[id]/questions - Get all questions for a survey
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await authorizeSurvey(request, id);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const questions = await prisma.question.findMany({
      where: { surveyId: id },
      orderBy: { order: "asc" },
    });

    return NextResponse.json(questions);
  } catch (error) {
    console.error("Error fetching questions:", error);
    return NextResponse.json(
      { error: "Failed to fetch questions" },
      { status: 500 }
    );
  }
}

// PUT /api/surveys/[id]/questions?questionId=... - Update a question
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await csrfGuard(request))) {
      return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
    }

    const { id } = await params;
    const auth = await authorizeSurvey(request, id);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(request.url);
    const questionId = searchParams.get("questionId");

    if (!questionId) {
      return NextResponse.json(
        { error: "questionId is required" },
        { status: 400 }
      );
    }
    const existingQuestion = await prisma.question.findFirst({
      where: { id: questionId, surveyId: id },
      select: { id: true },
    });
    if (!existingQuestion) {
      return NextResponse.json({ error: "Pregunta no encontrada" }, { status: 404 });
    }

    const body = await request.json();
    const { title, description, type, required, options, minValue, maxValue, minLabel, maxLabel, order } = body;

    const question = await prisma.question.update({
      where: { id: questionId },
      data: {
        ...(title !== undefined && { title }),
        ...(description !== undefined && { description: description || null }),
        ...(type !== undefined && { type }),
        ...(required !== undefined && { required }),
        ...(options !== undefined && { options: Array.isArray(options) ? JSON.stringify(options) : null }),
        ...(minValue !== undefined && { minValue }),
        ...(maxValue !== undefined && { maxValue }),
        ...(minLabel !== undefined && { minLabel: minLabel || null }),
        ...(maxLabel !== undefined && { maxLabel: maxLabel || null }),
        ...(order !== undefined && { order }),
      },
    });

    return NextResponse.json(question);
  } catch (error) {
    console.error("Error updating question:", error);
    return NextResponse.json(
      { error: "Failed to update question" },
      { status: 500 }
    );
  }
}

// DELETE /api/surveys/[id]/questions?questionId=... - Delete a question
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await csrfGuard(request))) {
      return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
    }

    const { id } = await params;
    const auth = await authorizeSurvey(request, id);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const { searchParams } = new URL(request.url);
    const questionId = searchParams.get("questionId");

    if (!questionId) {
      return NextResponse.json(
        { error: "questionId is required" },
        { status: 400 }
      );
    }

    const deleted = await prisma.question.deleteMany({
      where: { id: questionId, surveyId: id },
    });
    if (deleted.count === 0) {
      return NextResponse.json({ error: "Pregunta no encontrada" }, { status: 404 });
    }

    return NextResponse.json({ message: "Question deleted" });
  } catch (error) {
    console.error("Error deleting question:", error);
    return NextResponse.json(
      { error: "Failed to delete question" },
      { status: 500 }
    );
  }
}

// PATCH /api/surveys/[id]/questions - Reorder questions
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await csrfGuard(request))) {
      return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
    }

    const { id } = await params;
    const auth = await authorizeSurvey(request, id);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const body = await request.json();
    const { orderedIds } = body;

    if (
      !Array.isArray(orderedIds) ||
      orderedIds.length === 0 ||
      orderedIds.some((questionId) => typeof questionId !== "string") ||
      new Set(orderedIds).size !== orderedIds.length
    ) {
      return NextResponse.json(
        { error: "orderedIds array is required" },
        { status: 400 }
      );
    }

    const [matchingQuestions, totalQuestions] = await Promise.all([
      prisma.question.count({ where: { surveyId: id, id: { in: orderedIds } } }),
      prisma.question.count({ where: { surveyId: id } }),
    ]);
    if (matchingQuestions !== orderedIds.length || totalQuestions !== orderedIds.length) {
      return NextResponse.json({ error: "Las preguntas no pertenecen a esta encuesta" }, { status: 400 });
    }

    await prisma.$transaction(
      orderedIds.map((questionId: string, index: number) =>
        prisma.$executeRawUnsafe(
          `UPDATE "Question" SET "order" = $1 WHERE id = $2`,
          index + 1,
          questionId
        )
      )
    );

    const reordered = await prisma.question.findMany({
      where: { surveyId: id },
      orderBy: { order: "asc" },
    });

    return NextResponse.json(reordered);
  } catch (error) {
    console.error("Error reordering questions:", error);
    return NextResponse.json(
      { error: "Failed to reorder questions" },
      { status: 500 }
    );
  }
}
