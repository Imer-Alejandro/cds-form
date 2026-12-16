import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildExecutiveSummaryEmail, sendEmail } from "@/lib/email";
import {
  verifyJWT,
  canRespondSurvey,
  canEditSurvey,
  canBypassParticipationThreshold,
  getSessionFromRequest,
} from "@/lib/auth";
import { rateLimit, getClientIp, ipKey } from "@/lib/rate-limit";
import { TOTAL_EMPLOYEES } from "@/lib/departments";
import {
  deleteSurveySignature,
  SharePointIntegrationError,
  SignatureValidationError,
  uploadSurveySignature,
} from "@/lib/sharepoint";
import type { UploadedSignature } from "@/lib/sharepoint";

async function authorizeSurveyView(request: NextRequest, surveyId: string) {
  const sessionCookie = request.cookies.get("sdc_session")?.value;
  const session = sessionCookie ? await verifyJWT(sessionCookie) : null;
  const survey = await prisma.survey.findUnique({
    where: { id: surveyId },
    include: {
      departmentConfigs: true,
      questions: { select: { id: true, type: true, required: true, title: true } },
      accessGrants: session ? { where: { userId: session.userId } } : false,
    },
  });
  if (!survey) return { authorized: false, status: 404, error: "Encuesta no encontrada" } as const;
  if (!canRespondSurvey(session, survey)) {
    return { authorized: false, status: 403, error: "No autorizado" } as const;
  }
  return { authorized: true, survey } as const;
}

async function authorizeSurveyResults(request: NextRequest, surveyId: string) {
  const session = await getSessionFromRequest(request);
  const survey = await prisma.survey.findUnique({
    where: { id: surveyId },
    include: {
      questions: { select: { id: true, type: true, required: true, title: true } },
      accessGrants: session ? { where: { userId: session.userId } } : false,
    },
  });
  if (!survey) return { authorized: false, status: 404, error: "Encuesta no encontrada" } as const;
  if (!canEditSurvey(session, survey)) {
    return { authorized: false, status: 403, error: "No autorizado para consultar resultados" } as const;
  }
  return { authorized: true, survey, session } as const;
}

// POST /api/responses - Create or submit a survey response
export async function POST(request: NextRequest) {
  const uploadedSignatures: UploadedSignature[] = [];
  let signaturesCommitted = false;

  try {
    const ip = getClientIp(request);
    if (!rateLimit(ipKey(ip, "responses"), 30, 60 * 1000)) {
      return NextResponse.json(
        { error: "Demasiadas respuestas. Espera un momento." },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { surveyId, respondentId, respondentEmail, respondentName, respondentDepartment, answers, action } = body;

    if (!surveyId) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    if (action === "start") {
      const access = await authorizeSurveyView(request, surveyId);
      if (!access.authorized) {
        return NextResponse.json({ error: access.error }, { status: access.status });
      }

      const existingId = body.responseId;
      if (existingId) {
        const existing = await prisma.response.findFirst({
          where: { id: existingId, surveyId },
        });
        if (existing) {
          return NextResponse.json({ id: existing.id, status: existing.status });
        }
      }

      const response = await prisma.response.create({
        data: {
          surveyId,
          respondentId: respondentId || null,
          respondentEmail: respondentEmail || null,
          respondentName: respondentName || null,
          respondentDepartment: respondentDepartment || null,
          status: "STARTED",
        },
      });

      const survey = await prisma.survey.findUnique({
        where: { id: surveyId },
        include: { metadata: true },
      });
      if (survey?.metadata) {
        await prisma.surveyMetadata.update({
          where: { id: survey.metadata.id },
          data: { totalResponses: { increment: 1 } },
        });
      }

      return NextResponse.json(response, { status: 201 });
    }

    if (action === "status") {
      const access = await authorizeSurveyView(request, surveyId);
      if (!access.authorized) {
        return NextResponse.json({ error: access.error }, { status: access.status });
      }
      if (typeof body.responseId !== "string") {
        return NextResponse.json({ error: "responseId required" }, { status: 400 });
      }

      const response = await prisma.response.findFirst({
        where: { id: body.responseId, surveyId },
        select: { status: true },
      });
      return NextResponse.json({ status: response?.status ?? null });
    }

    if (action === "abandon") {
      const access = await authorizeSurveyView(request, surveyId);
      if (!access.authorized) {
        return NextResponse.json({ error: access.error }, { status: access.status });
      }

      const { responseId } = body;
      if (!responseId) {
        return NextResponse.json({ error: "responseId required" }, { status: 400 });
      }

      const existing = await prisma.response.findFirst({
        where: { id: responseId, surveyId },
        select: { status: true },
      });
      if (existing && existing.status !== "COMPLETED" && existing.status !== "ABANDONED") {
        await prisma.response.updateMany({
          where: { id: responseId, surveyId },
          data: { status: "ABANDONED" },
        });
        const survey = await prisma.survey.findUnique({ where: { id: surveyId }, include: { metadata: true } });
        if (survey?.metadata) {
          await prisma.surveyMetadata.update({
            where: { id: survey.metadata.id },
            data: { abandonedResponses: { increment: 1 } },
          });
        }
      }
      return NextResponse.json({ ok: true });
    }

    if (
      !Array.isArray(answers) ||
      answers.some(
        (answer) =>
          !answer ||
          typeof answer !== "object" ||
          typeof answer.questionId !== "string"
      )
    ) {
      return NextResponse.json({ error: "Invalid answers" }, { status: 400 });
    }

    const access = await authorizeSurveyView(request, surveyId);
    if (!access.authorized) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const existingId = body.responseId;
    if (existingId) {
      const existing = await prisma.response.findUnique({
        where: { id: existingId },
        select: { status: true, surveyId: true },
      });
      if (!existing || existing.surveyId !== surveyId || existing.status === "COMPLETED") {
        return NextResponse.json(
          { error: "Response already completed or not found" },
          { status: 400 }
        );
      }
    }

    const questionsById = new Map(access.survey.questions.map((question) => [question.id, question]));
    if (answers.some((answer) => !questionsById.has(answer.questionId))) {
      return NextResponse.json({ error: "Invalid question in response" }, { status: 400 });
    }

    for (const question of access.survey.questions) {
      if (question.type !== "SIGNATURE" || !question.required) continue;
      const submitted = answers.find((answer) => answer.questionId === question.id);
      if (!submitted?.value) {
        return NextResponse.json(
          { error: `La firma es obligatoria: ${question.title}` },
          { status: 400 }
        );
      }
    }

    const answerRecords: {
      questionId: string;
      value: string | null;
      selectedOptions: string | null;
    }[] = [];

    for (const answer of answers) {
      const question = questionsById.get(answer.questionId);
      if (!question) throw new Error("Validated question was not found.");

      if (question.type === "SIGNATURE" && answer.value != null) {
        if (typeof answer.value !== "object" || Array.isArray(answer.value)) {
          throw new SignatureValidationError("La firma enviada no tiene un formato válido.");
        }

        let uploaded: UploadedSignature;
        try {
          uploaded = await uploadSurveySignature({
            name: answer.value.name,
            imageData: answer.value.imageData,
            surveyId,
            responseId: typeof existingId === "string" ? existingId : "new",
          });
        } catch (error) {
          if (error instanceof SignatureValidationError || error instanceof SharePointIntegrationError) {
            throw error;
          }
          throw new SharePointIntegrationError("No se pudo conectar con SharePoint para guardar la firma.");
        }
        uploadedSignatures.push(uploaded);
        answerRecords.push({
          questionId: answer.questionId,
          value: JSON.stringify({
            name: answer.value.name.trim(),
            url: uploaded.url,
            fileName: uploaded.fileName,
            itemId: uploaded.id,
          }),
          selectedOptions: null,
        });
      } else {
        answerRecords.push({
          questionId: answer.questionId,
          value: answer.value != null ? String(answer.value) : null,
          selectedOptions: Array.isArray(answer.selectedOptions)
            ? JSON.stringify(answer.selectedOptions)
            : null,
        });
      }
    }

    let response;

    if (existingId) {
      response = await prisma.$transaction(async (transaction) => {
        await transaction.response.update({
          where: { id: existingId },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            respondentId: respondentId || null,
            respondentEmail: respondentEmail || null,
            respondentName: respondentName || null,
            respondentDepartment: respondentDepartment || null,
          },
        });
        await transaction.answer.deleteMany({ where: { responseId: existingId } });
        await transaction.answer.createMany({
          data: answerRecords.map((answer) => ({
            ...answer,
            responseId: existingId,
          })),
        });
        await transaction.surveyMetadata.updateMany({
          where: { surveyId },
          data: { completedResponses: { increment: 1 } },
        });
        return transaction.response.findUnique({
          where: { id: existingId },
          include: { answers: true },
        });
      });
    } else {
      response = await prisma.$transaction(async (transaction) => {
        const createdResponse = await transaction.response.create({
          data: {
            surveyId,
            respondentId: respondentId || null,
            respondentEmail: respondentEmail || null,
            respondentName: respondentName || null,
            respondentDepartment: respondentDepartment || null,
            status: "COMPLETED",
            completedAt: new Date(),
            answers: { create: answerRecords },
          },
          include: { answers: true },
        });
        await transaction.surveyMetadata.updateMany({
          where: { surveyId },
          data: {
            totalResponses: { increment: 1 },
            completedResponses: { increment: 1 },
          },
        });
        return createdResponse;
      });
    }

    signaturesCommitted = true;
    triggerCompletionEmails(surveyId).catch((err) =>
      console.error("Failed to send completion emails:", err)
    );

    return NextResponse.json(response, { status: 201 });
  } catch (error) {
    if (!signaturesCommitted) {
      await Promise.all(
        uploadedSignatures.map((signature) =>
          deleteSurveySignature(signature.id).catch((cleanupError) => {
            console.error("Failed to remove an uncommitted SharePoint signature:", cleanupError);
          })
        )
      );
    }
    console.error("Error submitting response:", error);
    if (error instanceof SignatureValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof SharePointIntegrationError) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    return NextResponse.json(
      { error: "Failed to submit response" },
      { status: 500 }
    );
  }
}

// GET /api/responses - Get responses with filtering
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const surveyId = searchParams.get("surveyId");
    const status = searchParams.get("status");
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "20");
    const skip = (page - 1) * limit;

    if (!surveyId) {
      return NextResponse.json(
        { error: "surveyId is required" },
        { status: 400 }
      );
    }

    const access = await authorizeSurveyResults(request, surveyId);
    if (!access.authorized) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    // Bloquear la lectura de respuestas hasta alcanzar el umbral de participación
    // (solo para sesiones autenticadas; los respondientes públicos consultan su propio estado)
    const thresholdBypassed = canBypassParticipationThreshold(access.session);
    const hasDeptQuestion = access.survey.questions.some((q: any) => q.type === "DEPARTMENT_SELECT");
    if (access.session && hasDeptQuestion && !thresholdBypassed) {
      const completed = await prisma.response.count({
        where: { surveyId, status: "COMPLETED" },
      });
      const threshold = access.survey.participationThreshold ?? 100;
      const percent = Math.round((Math.min(completed, TOTAL_EMPLOYEES) / TOTAL_EMPLOYEES) * 100);
      if (percent < threshold) {
        const missing = TOTAL_EMPLOYEES - Math.min(completed, TOTAL_EMPLOYEES);
        return NextResponse.json(
          {
            error:
              "Los resultados están bloqueados hasta alcanzar el umbral de participación",
            locked: true,
            percent,
            threshold,
            missing,
          },
          { status: 403 }
        );
      }
    }

    const where: any = { surveyId };
    if (status) where.status = status;

    const responses = await prisma.response.findMany({
      where,
      include: {
        respondent: { select: { id: true, name: true, email: true } },
        answers: {
          include: { question: { select: { id: true, title: true, type: true } } },
        },
      },
      skip,
      take: limit,
      orderBy: { completedAt: "desc" },
    });

    const total = await prisma.response.count({ where });

    return NextResponse.json({
      responses,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      thresholdBypassed,
    });
  } catch (error) {
    console.error("Error fetching responses:", error);
    return NextResponse.json(
      { error: "Failed to fetch responses" },
      { status: 500 }
    );
  }
}

async function triggerCompletionEmails(surveyId: string) {
  const survey = await prisma.survey.findUnique({
    where: { id: surveyId },
    include: {
      metadata: true,
      departmentConfigs: {
        where: { sendOnCompletion: true },
        include: { responsible: { select: { id: true, name: true, email: true } } },
      },
      questions: { orderBy: { order: "asc" } },
    },
  });

  if (!survey || survey.departmentConfigs.length === 0) return;

  const responses = await prisma.response.findMany({
    where: { surveyId, status: "COMPLETED" },
    include: { answers: true },
    orderBy: { completedAt: "desc" },
  });

  const latestResponse = responses[0];

  const totalResponses = responses.length;
  const completedResponses = survey.metadata?.completedResponses ?? totalResponses;
  const abandonedResponses = survey.metadata?.abandonedResponses ?? 0;
  const completionRate = totalResponses > 0 ? (completedResponses / totalResponses) * 100 : 0;

  let totalRating = 0;
  let ratingCount = 0;
  const ratingDistributions: Record<number, number> = {};
  const questionSummaries: { title: string; type: string; summary: string }[] = [];

  for (const question of survey.questions) {
    const questionAnswers = responses
      .flatMap((r) => r.answers)
      .filter((a) => a.questionId === question.id);

    if (question.type === "RATING") {
      for (const a of questionAnswers) {
        const val = parseInt(a.value || "0");
        if (val > 0) {
          totalRating += val;
          ratingCount++;
          ratingDistributions[val] = (ratingDistributions[val] || 0) + 1;
        }
      }
      questionSummaries.push({
        title: question.title,
        type: "RATING",
        summary: `Promedio: ${ratingCount > 0 ? (totalRating / ratingCount).toFixed(1) : "N/A"} de 5 estrellas`,
      });
    } else if (
      question.type === "MULTIPLE_CHOICE" ||
      question.type === "DEPARTMENT_SELECT" ||
      question.type === "COUNTRY_SELECT" ||
      question.type === "NATIONALITY_SELECT"
    ) {
      const counts: Record<string, number> = {};
      for (const a of questionAnswers) {
        if (a.value) counts[a.value] = (counts[a.value] || 0) + 1;
      }
      const sorted = Object.entries(counts).sort(([, a], [, b]) => b - a);
      const top = sorted[0];
      questionSummaries.push({
        title: question.title,
        type: "MULTIPLE_CHOICE",
        summary: top ? `Mas seleccionada: "${top[0]}" (${top[1]} respuestas)` : "Sin respuestas",
      });
    } else if (question.type === "NET_PROMOTER_SCORE") {
      const scores = questionAnswers.map((a) => parseInt(a.value || "0")).filter((v) => !isNaN(v));
      if (scores.length > 0) {
        const promoters = scores.filter((s) => s >= 9).length;
        const detractors = scores.filter((s) => s <= 6).length;
        const nps = Math.round(((promoters - detractors) / scores.length) * 100);
        questionSummaries.push({
          title: question.title,
          type: "NET_PROMOTER_SCORE",
          summary: `NPS: ${nps > 0 ? "+" : ""}${nps} (${scores.length} respuestas)`,
        });
      }
    } else if (question.type === "CHECKBOX") {
      const counts: Record<string, number> = {};
      for (const a of questionAnswers) {
        try {
          const opts = JSON.parse(a.selectedOptions || "[]");
          if (Array.isArray(opts)) {
            for (const o of opts) counts[o] = (counts[o] || 0) + 1;
          }
        } catch {}
      }
      const sorted = Object.entries(counts).sort(([, a], [, b]) => b - a).slice(0, 3);
      questionSummaries.push({
        title: question.title,
        type: "CHECKBOX",
        summary: sorted.length > 0 ? `Top: ${sorted.map(([k, v]) => `"${k}" (${v})`).join(", ")}` : "Sin respuestas",
      });
    } else if (question.type === "SCALE") {
      const vals = questionAnswers.map((a) => parseInt(a.value || "0")).filter((v) => !isNaN(v));
      const avg = vals.length > 0 ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : "N/A";
      questionSummaries.push({
        title: question.title,
        type: "SCALE",
        summary: `Promedio: ${avg} (${vals.length} respuestas)`,
      });
    }
  }

  const avgRating = ratingCount > 0 ? totalRating / ratingCount : null;
  const satisfactionRate = avgRating != null ? (avgRating / 5) * 100 : completionRate;
  const sentimentScore = satisfactionRate / 100;
  const sentimentLabel = sentimentScore >= 0.7 ? "Positivo" : sentimentScore >= 0.4 ? "Neutro" : "Negativo";

  const keyFindings: string[] = [];
  if (avgRating != null) {
    keyFindings.push(`Calificacion promedio: ${avgRating.toFixed(1)} de 5 estrellas`);
  }
  if (completionRate > 0) {
    keyFindings.push(`Tasa de finalizacion: ${completionRate.toFixed(0)}%`);
  }
  if (abandonedResponses > 0) {
    keyFindings.push(`${abandonedResponses} respuesta(s) abandonada(s)`);
  }
  const topRating = Object.entries(ratingDistributions).sort(([, a], [, b]) => b - a)[0];
  if (topRating) {
    keyFindings.push(`Calificacion mas comun: ${topRating[0]} estrellas (${topRating[1]} veces)`);
  }

  const surveyUrl = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}/survey/${surveyId}/results`
    : `http://localhost:3000/survey/${surveyId}/results`;

  for (const config of survey.departmentConfigs) {
    if (!config.responsible?.email) continue;
    try {
      const html = buildExecutiveSummaryEmail({
        surveyTitle: survey.title,
        respondentName: latestResponse?.respondentName || null,
        respondentEmail: latestResponse?.respondentEmail || null,
        completedAt: latestResponse?.completedAt?.toISOString() || new Date().toISOString(),
        totalResponses,
        completedResponses,
        abandonedResponses,
        completionRate,
        averageRating: avgRating,
        sentimentScore,
        sentimentLabel,
        satisfactionRate,
        npsScore: null,
        keyFindings,
        questionSummaries,
        surveyUrl,
      });

      await sendEmail({
        to: config.responsible.email,
        subject: `Resumen Ejecutivo: ${survey.title}`,
        html,
      });
    } catch (err) {
      console.error(`Failed to send email to ${config.responsible.email}:`, err);
    }
  }
}
