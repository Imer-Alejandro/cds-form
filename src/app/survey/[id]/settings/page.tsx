"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { Modal } from "@/components/Modal";
import { LoadingSpinner } from "@/components/Loading";
import { Alert, showToast } from "@/components/Alert";
import { motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";

interface Survey {
  id: string;
  title: string;
  isPublished: boolean;
  isShared: boolean;
  isOwner: boolean;
}

interface ShareUser {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "MANAGER" | "VIEWER";
}

interface AccessGrant {
  userId: string;
  canRespond: boolean;
  canEdit: boolean;
}

const USER_GROUP_LABELS = {
  ADMIN: "Administradores",
  MANAGER: "Responsables",
  VIEWER: "Usuarios",
} as const;

export default function SurveySettingsPage() {
  const params = useParams();
  const router = useRouter();
  const surveyId = params.id as string;

  const [survey, setSurvey] = useState<Survey | null>(null);
  const [loading, setLoading] = useState(true);
  const [showShareModal, setShowShareModal] = useState(false);
  const [users, setUsers] = useState<ShareUser[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [isShared, setIsShared] = useState(false);
  const [savingSharing, setSavingSharing] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);
  const surveyUrl = typeof window === "undefined" ? "" : `${window.location.origin}/survey/${surveyId}`;

  function downloadQR() {
    const container = qrRef.current;
    if (!container) return;
    const svg = container.querySelector("svg");
    if (!svg) return;

    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas = document.createElement("canvas");
    const size = 1024;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      const link = document.createElement("a");
      link.download = `qr-${survey?.title || "encuesta"}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    };
    img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svgData)));
  }

  useEffect(() => {
    let active = true;
    async function loadSurvey() {
      try {
        const response = await fetch(`/api/surveys/${surveyId}`);
        if (!response.ok) throw new Error("Survey not found");
        const data = await response.json();
        if (!active) return;
        setSurvey(data);
        setIsShared(data.isShared);
        if (data.isOwner) {
          const sharingResponse = await fetch(`/api/surveys/${surveyId}/sharing`);
          if (!sharingResponse.ok) throw new Error("No se pudo cargar la configuración de acceso");
          const sharingData = await sharingResponse.json();
          if (!active) return;
          setUsers(sharingData.users);
          setGrants(sharingData.grants);
          setIsShared(sharingData.isShared);
        }
      } catch {
        if (active) {
          showToast("Error al cargar la encuesta", "error");
          router.push("/dashboard");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSurvey();
    return () => {
      active = false;
    };
  }, [router, surveyId]);

  function setPermission(userId: string, permission: "canRespond" | "canEdit", enabled: boolean) {
    setGrants((current) => {
      const existing = current.find((grant) => grant.userId === userId);
      if (!existing) {
        return [...current, {
          userId,
          canRespond: permission === "canRespond" && enabled,
          canEdit: permission === "canEdit" && enabled,
        }];
      }
      return current.map((grant) =>
        grant.userId === userId ? { ...grant, [permission]: enabled } : grant
      );
    });
  }

  function setGroupPermission(
    role: ShareUser["role"],
    permission: "canRespond" | "canEdit",
    enabled: boolean
  ) {
    const groupUsers = users.filter((user) => user.role === role);
    setGrants((current) => [
      ...current.filter((grant) => !groupUsers.some((user) => user.id === grant.userId)),
      ...groupUsers.map((user) => {
        const existing = current.find((grant) => grant.userId === user.id);
        return {
          userId: user.id,
          canRespond: permission === "canRespond" ? enabled : existing?.canRespond ?? false,
          canEdit: permission === "canEdit" ? enabled : existing?.canEdit ?? false,
        };
      }),
    ]);
  }

  async function saveSharing() {
    setSavingSharing(true);
    try {
      const response = await fetch(`/api/surveys/${surveyId}/sharing`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isShared,
          grants: grants.filter((grant) => grant.canRespond || grant.canEdit),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo guardar");
      showToast("Permisos de acceso guardados", "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Error al guardar permisos", "error");
    } finally {
      setSavingSharing(false);
    }
  }

  async function handleSendInvitations(emails: string[]) {
    try {
      const response = await fetch("/api/email/send-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surveyId,
          emails,
        }),
      });

      const data = await response.json();
      showToast(
        `✓ ${data.successCount} invitaciones enviadas, ${data.failureCount} errores`,
        "success"
      );
      setShowShareModal(false);
    } catch {
      showToast("Error al enviar invitaciones", "error");
    }
  }

  if (loading) return <LoadingSpinner text="Cargando configuración..." />;
  if (!survey) return null;

  return (
    <main className="min-h-screen bg-[#f5f5f5] py-8 px-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
        >
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Configuración de Encuesta</h1>
            <p className="mt-1 text-sm text-slate-500">
              {survey.title}
            </p>
          </div>
          <Button onClick={() => router.back()} variant="secondary" className="self-start">
            Volver
          </Button>
        </motion.div>

        {survey.isOwner && (
          <section className="rounded-lg border border-slate-200 bg-white p-6">
            <h2 className="text-xl font-semibold text-slate-900">Acceso compartido</h2>
            <p className="mt-1 text-sm text-slate-600">
              Comparte este formulario con usuarios registrados. Los cambios se guardan al presionar el botón.
            </p>
            <label className="mt-5 flex items-center gap-3 text-sm font-medium text-slate-900">
              <input
                type="checkbox"
                checked={isShared}
                onChange={(event) => setIsShared(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Habilitar acceso compartido
            </label>

            <div className="mt-5 divide-y divide-slate-100">
              <div className="grid grid-cols-[minmax(0,1fr)_100px_100px] gap-3 pb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <span>Usuario registrado</span>
                <span>Responder</span>
                <span>Editar</span>
              </div>
              {users.length === 0 ? (
                <p className="py-4 text-sm text-slate-500">No hay otros usuarios registrados.</p>
              ) : (["ADMIN", "MANAGER", "VIEWER"] as const).map((role) => {
                const groupUsers = users.filter((user) => user.role === role);
                if (groupUsers.length === 0) return null;
                const groupGrants = groupUsers.map((user) =>
                  grants.find((grant) => grant.userId === user.id)
                );
                return (
                  <div key={role}>
                    <div className="grid grid-cols-[minmax(0,1fr)_100px_100px] items-center gap-3 bg-slate-50 px-2 py-2">
                      <h3 className="text-sm font-semibold text-slate-700">{USER_GROUP_LABELS[role]}</h3>
                      <label className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={groupGrants.every((grant) => grant?.canRespond)}
                          onChange={(event) => setGroupPermission(role, "canRespond", event.target.checked)}
                          aria-label={`Permitir responder al grupo ${USER_GROUP_LABELS[role]}`}
                          className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        Grupo
                      </label>
                      <label className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={groupGrants.every((grant) => grant?.canEdit)}
                          onChange={(event) => setGroupPermission(role, "canEdit", event.target.checked)}
                          aria-label={`Permitir editar al grupo ${USER_GROUP_LABELS[role]}`}
                          className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        Grupo
                      </label>
                    </div>
                    {groupUsers.map((user) => {
                      const grant = grants.find((item) => item.userId === user.id);
                      return (
                        <div key={user.id} className="grid grid-cols-[minmax(0,1fr)_100px_100px] items-center gap-3 py-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900">{user.name}</p>
                            <p className="truncate text-xs text-slate-500">{user.email}</p>
                          </div>
                          <label className="flex items-center gap-2 text-sm text-slate-700">
                            <input
                              type="checkbox"
                              checked={grant?.canRespond ?? false}
                              onChange={(event) => setPermission(user.id, "canRespond", event.target.checked)}
                              aria-label={`Permitir responder a ${user.name}`}
                              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                            />
                            Sí
                          </label>
                          <label className="flex items-center gap-2 text-sm text-slate-700">
                            <input
                              type="checkbox"
                              checked={grant?.canEdit ?? false}
                              onChange={(event) => setPermission(user.id, "canEdit", event.target.checked)}
                              aria-label={`Permitir editar a ${user.name}`}
                              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                            />
                            Sí
                          </label>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <Button className="mt-5" onClick={saveSharing} loading={savingSharing}>
              Guardar permisos
            </Button>
          </section>
        )}

        {/* Share Section */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 rounded-lg border border-slate-200 bg-white p-6"
        >
          <h2 className="text-xl font-semibold text-slate-900 mb-4">
            Compartir Encuesta
          </h2>
          
          {!survey.isPublished && (
            <Alert
              type="warning"
              title="Encuesta no publicada"
              message="Debes publicar la encuesta antes de compartirla"
            />
          )}

          <div className="mt-6 space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-900 mb-2">
                Enlace directo
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={surveyUrl}
                  readOnly
                  className="flex-1 rounded-lg border border-slate-300 px-4 py-2 bg-slate-50"
                />
                <Button
                  onClick={() => {
                    navigator.clipboard.writeText(surveyUrl);
                    showToast("Enlace copiado", "success");
                  }}
                >
                  Copiar
                </Button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-900 mb-2">
                Código QR
              </label>
              <div ref={qrRef} className="flex justify-center p-4 border border-slate-200 rounded-lg bg-white">
                <QRCodeSVG value={surveyUrl} size={200} />
              </div>
              <Button fullWidth variant="secondary" className="mt-2" onClick={downloadQR}>
                Descargar QR (PNG)
              </Button>
            </div>

            {survey.isOwner && (
              <Button
                fullWidth
                onClick={() => setShowShareModal(true)}
                disabled={!survey.isPublished}
              >
                Enviar Invitaciones por Email
              </Button>
            )}
          </div>
        </motion.div>

      </div>

      {/* Share Modal */}
      {survey.isOwner && <Modal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        title="Enviar Invitaciones"
      >
        <div className="space-y-4">
          <textarea
            placeholder="correo1@company.com&#10;correo2@company.com&#10;correo3@company.com"
            rows={6}
            className="w-full rounded-lg border border-slate-300 px-4 py-2 focus:border-blue-500 focus:outline-none"
            id="emails-input"
          />
          <p className="text-sm text-slate-600">
            Ingresa los emails separados por saltos de línea
          </p>
          <div className="flex gap-3">
            <Button
              variant="secondary"
              fullWidth
              onClick={() => setShowShareModal(false)}
            >
              Cancelar
            </Button>
            <Button
              fullWidth
              onClick={() => {
                const textarea = document.getElementById(
                  "emails-input"
                ) as HTMLTextAreaElement;
                const emails = textarea.value
                  .split("\n")
                  .map((e) => e.trim())
                  .filter((e) => e);
                handleSendInvitations(emails);
              }}
            >
              Enviar
            </Button>
          </div>
        </div>
      </Modal>}
    </main>
  );
}
