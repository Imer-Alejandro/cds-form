import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAllowedOrigin, verifyJWT } from "@/lib/auth";

type GrantInput = {
  userId: string;
  canRespond: boolean;
  canEdit: boolean;
};

async function getOwnerSurvey(request: NextRequest, surveyId: string) {
  const token = request.cookies.get("sdc_session")?.value;
  const session = token ? await verifyJWT(token) : null;
  if (!session) return { error: "No autorizado", status: 401 } as const;

  const survey = await prisma.survey.findUnique({
    where: { id: surveyId },
    select: { id: true, createdBy: true },
  });
  if (!survey) return { error: "Encuesta no encontrada", status: 404 } as const;
  if (survey.createdBy !== session.userId) {
    return { error: "Solo el propietario puede administrar el acceso", status: 403 } as const;
  }

  return { survey } as const;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await getOwnerSurvey(request, id);
    if ("error" in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const [survey, users, grants] = await Promise.all([
      prisma.survey.findUnique({ where: { id }, select: { isShared: true } }),
      prisma.user.findMany({
        where: { id: { not: auth.survey.createdBy } },
        select: { id: true, name: true, email: true, role: true },
        orderBy: [{ role: "asc" }, { name: "asc" }],
      }),
      prisma.surveyAccess.findMany({
        where: { surveyId: id },
        select: { userId: true, canRespond: true, canEdit: true },
      }),
    ]);

    return NextResponse.json({ isShared: survey?.isShared ?? false, users, grants });
  } catch (error) {
    console.error("Error fetching survey access:", error);
    return NextResponse.json({ error: "No se pudo cargar el acceso" }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAllowedOrigin(request)) {
      return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
    }

    const { id } = await params;
    const auth = await getOwnerSurvey(request, id);
    if ("error" in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    if (
      typeof body.isShared !== "boolean" ||
      !Array.isArray(body.grants) ||
      body.grants.some(
        (grant: GrantInput) =>
          !grant ||
          typeof grant.userId !== "string" ||
          typeof grant.canRespond !== "boolean" ||
          typeof grant.canEdit !== "boolean"
      )
    ) {
      return NextResponse.json({ error: "Configuración de acceso inválida" }, { status: 400 });
    }

    const grants = (body.grants as GrantInput[]).filter(
      (grant) => grant.canRespond || grant.canEdit
    );
    const userIds = grants.map((grant) => grant.userId);
    if (new Set(userIds).size !== userIds.length) {
      return NextResponse.json({ error: "Hay usuarios duplicados" }, { status: 400 });
    }

    if (userIds.length > 0) {
      const usersFound = await prisma.user.count({
        where: { id: { in: userIds }, NOT: { id: auth.survey.createdBy } },
      });
      if (usersFound !== userIds.length) {
        return NextResponse.json({ error: "Uno o más usuarios no están registrados" }, { status: 400 });
      }
    }

    await prisma.$transaction(async (transaction) => {
      await transaction.survey.update({
        where: { id },
        data: { isShared: body.isShared },
      });
      await transaction.surveyAccess.deleteMany({ where: { surveyId: id } });
      if (grants.length > 0) {
        await transaction.surveyAccess.createMany({
          data: grants.map((grant) => ({ surveyId: id, ...grant })),
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error updating survey access:", error);
    return NextResponse.json({ error: "No se pudo guardar el acceso" }, { status: 500 });
  }
}
