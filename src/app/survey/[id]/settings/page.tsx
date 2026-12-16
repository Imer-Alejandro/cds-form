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
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [users, setUsers] = useState<ShareUser[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [savedGrants, setSavedGrants] = useState<AccessGrant[]>([]);
  const [isShared, setIsShared] = useState(false);
  const [savedIsShared, setSavedIsShared] = useState(false);
  const [savingSharing, setSavingSharing] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);
  const linkCopiedTimeoutRef = useRef<number | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const surveyUrl = typeof window === "undefined" ? "" : `${window.location.origin}/survey/${surveyId}`;

  async function copySurveyLink() {
    try {
      await navigator.clipboard.writeText(surveyUrl);
      setLinkCopied(true);
      if (linkCopiedTimeoutRef.current !== null) {
        window.clearTimeout(linkCopiedTimeoutRef.current);
      }
      linkCopiedTimeoutRef.current = window.setTimeout(() => {
        setLinkCopied(false);
        linkCopiedTimeoutRef.current = null;
      }, 2400);
      showToast("Enlace copiado", "success");
    } catch {
      setLinkCopied(false);
      showToast("No se pudo copiar el enlace", "error");
    }
  }

  useEffect(() => {
    return () => {
      if (linkCopiedTimeoutRef.current !== null) {
        window.clearTimeout(linkCopiedTimeoutRef.current);
      }
    };
  }, []);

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
          setSavedGrants(sharingData.grants);
          setIsShared(sharingData.isShared);
          setSavedIsShared(sharingData.isShared);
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

  function openAccessModal() {
    setGrants(savedGrants);
    setIsShared(savedIsShared);
    setShowAccessModal(true);
  }

  function closeAccessModal() {
    if (savingSharing) return;
    setGrants(savedGrants);
    setIsShared(savedIsShared);
    setShowAccessModal(false);
  }

  async function saveSharing() {
    setSavingSharing(true);
    try {
      const activeGrants = grants.filter((grant) => grant.canRespond || grant.canEdit);
      const response = await fetch(`/api/surveys/${surveyId}/sharing`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isShared,
          grants: activeGrants,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo guardar");
      setGrants(activeGrants);
      setSavedGrants(activeGrants);
      setSavedIsShared(isShared);
      setSurvey((current) => current ? { ...current, isShared } : current);
      setShowAccessModal(false);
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

  const sharedUserCount = savedGrants.filter((grant) => grant.canRespond || grant.canEdit).length;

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
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z" />
                  </svg>
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-slate-900">Acceso compartido</h2>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                      savedIsShared
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-600"
                    }`}>
                      {savedIsShared ? "Activo" : "Desactivado"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    {savedIsShared
                      ? `${sharedUserCount} usuario${sharedUserCount === 1 ? "" : "s"} con permisos asignados`
                      : "Asigna permisos para que otros usuarios puedan responder o editar"}
                  </p>
                </div>
              </div>
              <Button variant="secondary" onClick={openAccessModal} className="self-start sm:self-auto">
                Configurar acceso
              </Button>
            </div>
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
                <Button variant={linkCopied ? "success" : "primary"} onClick={copySurveyLink}>
                  <motion.span
                    key={linkCopied ? "copied" : "copy"}
                    initial={{ opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="inline-flex items-center gap-2"
                  >
                    {linkCopied ? (
                      <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m5 12 4 4L19 6" />
                      </svg>
                    ) : null}
                    {linkCopied ? "Copiado" : "Copiar"}
                  </motion.span>
                </Button>
              </div>
              {linkCopied && (
                <motion.p
                  role="status"
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mt-2 flex items-center gap-2 text-sm font-medium text-emerald-700"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  ¡Enlace copiado! Ya puedes compartirlo.
                </motion.p>
              )}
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

      {survey.isOwner && (
        <Modal
          isOpen={showAccessModal}
          onClose={closeAccessModal}
          title="Configurar acceso compartido"
        >
          <div className="max-h-[65vh] space-y-5 overflow-y-auto pr-1">
            <p className="text-sm text-slate-600">
              Elige quién puede responder o editar esta encuesta. Los cambios se aplican al guardarlos.
            </p>

            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <span>
                <span className="block text-sm font-semibold text-slate-900">Habilitar acceso compartido</span>
                <span className="mt-0.5 block text-xs text-slate-500">Permite usar los permisos asignados abajo.</span>
              </span>
              <input
                type="checkbox"
                checked={isShared}
                onChange={(event) => setIsShared(event.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
            </label>

            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              <div className="grid grid-cols-[minmax(0,1fr)_76px_76px] gap-2 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 sm:grid-cols-[minmax(0,1fr)_100px_100px] sm:gap-3">
                <span>Usuario registrado</span>
                <span>Responder</span>
                <span>Editar</span>
              </div>
              {users.length === 0 ? (
                <p className="px-3 py-4 text-sm text-slate-500">No hay otros usuarios registrados.</p>
              ) : (["ADMIN", "MANAGER", "VIEWER"] as const).map((role) => {
                const groupUsers = users.filter((user) => user.role === role);
                if (groupUsers.length === 0) return null;
                const groupGrants = groupUsers.map((user) =>
                  grants.find((grant) => grant.userId === user.id)
                );
                return (
                  <div key={role}>
                    <div className="grid grid-cols-[minmax(0,1fr)_76px_76px] items-center gap-2 bg-slate-50 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_100px_100px] sm:gap-3">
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
                        <div key={user.id} className="grid grid-cols-[minmax(0,1fr)_76px_76px] items-center gap-2 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_100px_100px] sm:gap-3">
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

            <div className="flex gap-3 border-t border-slate-100 pt-4">
              <Button variant="secondary" fullWidth onClick={closeAccessModal} disabled={savingSharing}>
                Cancelar
              </Button>
              <Button fullWidth onClick={saveSharing} loading={savingSharing} disabled={savingSharing}>
                Guardar permisos
              </Button>
            </div>
          </div>
        </Modal>
      )}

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
