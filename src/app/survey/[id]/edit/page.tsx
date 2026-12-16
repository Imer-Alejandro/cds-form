"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/Button";
import { LoadingSpinner } from "@/components/Loading";
import { Modal } from "@/components/Modal";
import { Alert, showToast } from "@/components/Alert";
import { motion, AnimatePresence } from "framer-motion";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { COMPANY_DEPARTMENTS, isPrivateDepartment } from "@/lib/departments";
import { COUNTRY_OPTIONS, NATIONALITY_OPTIONS } from "@/lib/geography";

interface Question {
  id: string;
  title: string;
  description?: string;
  type: string;
  required: boolean;
  order: number;
  options?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  minLabel?: string | null;
  maxLabel?: string | null;
}

interface Survey {
  id: string;
  title: string;
  description?: string;
  status: string;
  isPublished: boolean;
  canEdit: boolean;
  participationThreshold?: number;
  questions: Question[];
}

function QuestionTypeIcon({ type, className }: { type: string; className: string }) {
  let shape;
  switch (type) {
    case "SHORT_TEXT":
      shape = <><path d="M4 6h16M4 10h10" /><path d="m16 15 1.5-1.5L19 15l-1.5 1.5L16 15Z" /></>;
      break;
    case "LONG_TEXT":
      shape = <><path d="M4 5h16M4 9h16M4 13h12M4 17h9" /></>;
      break;
    case "MULTIPLE_CHOICE":
      shape = <><circle cx="6" cy="6" r="2" /><circle cx="6" cy="12" r="2" /><circle cx="6" cy="18" r="2" /><path d="M11 6h9M11 12h9M11 18h9" /></>;
      break;
    case "CHECKBOX":
      shape = <><rect x="4" y="4" width="5" height="5" rx="1" /><path d="m5.5 6.5 1 1 2-2" /><path d="M12 6.5h8M4 14h5v5H4zM12 16.5h8" /></>;
      break;
    case "RATING":
      shape = <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" />;
      break;
    case "SCALE":
      shape = <><path d="M4 12h16M5 9v6M9 10v4M13 9v6M17 10v4M21 9v6" /></>;
      break;
    case "DATE":
      shape = <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M7 3v4M17 3v4M4 9h16M8 13h2M14 13h2M8 16h2" /></>;
      break;
    case "EMAIL":
      shape = <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>;
      break;
    case "NET_PROMOTER_SCORE":
      shape = <><path d="M4 19V5M4 19h17M8 15l4-4 3 2 5-6" /><path d="M16 7h4v4" /></>;
      break;
    case "DEPARTMENT_SELECT":
      shape = <><path d="M4 20V5l8-2 8 2v15M2 20h20" /><path d="M8 7h2M14 7h2M8 11h2M14 11h2M11 20v-5h2v5" /></>;
      break;
    case "COUNTRY_SELECT":
    case "NATIONALITY_SELECT":
      shape = <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></>;
      break;
    case "SIGNATURE":
      shape = <><path d="M3 17c3-1 4-7 6-7 2 0-1 7 1 7 1 0 2-4 3-4s0 4 2 4c1 0 2-2 3-2" /><path d="M4 21h16" /></>;
      break;
    default:
      shape = <><path d="M4 6h16M4 12h16M4 18h16" /></>;
  }

  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape}
    </svg>
  );
}

const questionTypes = [
  { value: "SHORT_TEXT", label: "Texto Corto", hasOptions: false },
  { value: "LONG_TEXT", label: "Texto Largo", hasOptions: false },
  { value: "MULTIPLE_CHOICE", label: "Opción Múltiple", hasOptions: true },
  { value: "CHECKBOX", label: "Casillas", hasOptions: true },
  { value: "RATING", label: "Calificación", hasOptions: false },
  { value: "SCALE", label: "Escala", hasOptions: false },
  { value: "DATE", label: "Fecha", hasOptions: false },
  { value: "EMAIL", label: "Email", hasOptions: false },
  { value: "NET_PROMOTER_SCORE", label: "NPS", hasOptions: false },
  { value: "DEPARTMENT_SELECT", label: "Selección de Departamento", hasOptions: true, autoOptions: true },
  { value: "COUNTRY_SELECT", label: "Selección de País", hasOptions: true, autoOptions: true },
  { value: "NATIONALITY_SELECT", label: "Selección de Nacionalidad", hasOptions: true, autoOptions: true },
  { value: "SIGNATURE", label: "Firma", hasOptions: false },
];

const emptyQuestion = {
  title: "",
  type: "SHORT_TEXT",
  required: true,
  description: "",
  options: [] as string[],
  minValue: "",
  maxValue: "",
  minLabel: "",
  maxLabel: "",
};

function SortableQuestion({
  question,
  index,
  onEdit,
  onDelete,
  deleting,
}: {
  question: Question;
  index: number;
  onEdit: (q: Question) => void;
  onDelete: (id: string) => void;
  deleting: string | null;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: question.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 50 : undefined,
  };

  const opts = (() => {
    if (!question.options) return [];
    try {
      const parsed = JSON.parse(question.options);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();
  const typeInfo = questionTypes.find((t) => t.value === question.type);

  return (
    <motion.div
      ref={setNodeRef}
      style={style}
      layout
      className={`rounded-xl border bg-white p-5 transition shadow-sm ${
        isDragging ? "border-[#0d7377] shadow-md ring-2 ring-[#0d7377]/20" : "border-slate-200 hover:border-slate-300"
      }`}
    >
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <button
            {...attributes}
            {...listeners}
            className="mt-1 cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 transition shrink-0 touch-none"
            title="Arrastrar para reordenar"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="9" cy="6" r="1.5" /><circle cx="15" cy="6" r="1.5" />
              <circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" />
              <circle cx="9" cy="18" r="1.5" /><circle cx="15" cy="18" r="1.5" />
            </svg>
          </button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-bold uppercase tracking-wider bg-teal-50 text-[#0d7377] px-2 py-1 rounded border border-teal-100">
                <QuestionTypeIcon type={question.type} className="h-4 w-4" />
              </span>
              <h3 className="text-base font-bold text-slate-900 truncate">
                {index + 1}. {question.title}
              </h3>
              {question.required && (
                <span className="text-[11px] font-semibold bg-red-50 text-red-600 border border-red-100 px-2 py-0.5 rounded whitespace-nowrap">Requerida</span>
              )}
            </div>
            {question.description && (
              <p className="mt-1.5 text-sm text-slate-500">{question.description}</p>
            )}
            <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
              <span className="bg-slate-100 px-2 py-0.5 rounded font-medium">{typeInfo?.label}</span>
              {opts.length > 0 && (
                <span className="text-slate-400">· {opts.length} opciones: {opts.slice(0, 3).join(", ")}{opts.length > 3 ? "..." : ""}</span>
              )}
              {question.minValue != null && question.maxValue != null && (
                <span className="text-slate-400">· {question.minValue}–{question.maxValue}{question.minLabel ? ` (${question.minLabel})` : ""}{question.maxLabel ? ` → (${question.maxLabel})` : ""}</span>
              )}
            </div>
          </div>
        </div>
        <div className="flex gap-2 ml-4 shrink-0">
          <Button size="sm" variant="secondary" onClick={() => onEdit(question)}>Editar</Button>
          <Button size="sm" variant="danger" onClick={() => onDelete(question.id)} loading={deleting === question.id}>Eliminar</Button>
        </div>
      </div>
    </motion.div>
  );
}

export default function SurveyEditorPage() {
  const params = useParams();
  const router = useRouter();
  const surveyId = params.id as string;

  const [survey, setSurvey] = useState<Survey | null>(null);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [form, setForm] = useState(emptyQuestion);
  const [newOption, setNewOption] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [savingThreshold, setSavingThreshold] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  useEffect(() => {
    fetchSurvey();
  }, [surveyId]);

  function parseOptions(q: Question): string[] {
    if (!q.options) return [];
    try {
      const parsed = JSON.parse(q.options);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function fetchSurvey() {
    try {
      const response = await fetch(`/api/surveys/${surveyId}`);
      if (!response.ok) throw new Error("Survey not found");
      const data = await response.json();
      if (!data.canEdit) throw new Error("No tienes permiso para editar esta encuesta");
      setSurvey(data);
    } catch (error) {
      showToast("Error al cargar la encuesta", "error");
      router.push("/dashboard");
    } finally {
      setLoading(false);
    }
  }

  function openAddModal() {
    setEditingQuestion(null);
    setForm({ ...emptyQuestion });
    setNewOption("");
    setShowModal(true);
  }

  function openEditModal(q: Question) {
    setEditingQuestion(q);
    setForm({
      title: q.title,
      type: q.type,
      required: q.required,
      description: q.description || "",
      options: parseOptions(q),
      minValue: q.minValue != null ? String(q.minValue) : "",
      maxValue: q.maxValue != null ? String(q.maxValue) : "",
      minLabel: q.minLabel || "",
      maxLabel: q.maxLabel || "",
    });
    setNewOption("");
    setShowModal(true);
  }

  function addOption() {
    const trimmed = newOption.trim();
    if (!trimmed) return;
    if (form.options.includes(trimmed)) {
      showToast("La opción ya existe", "error");
      return;
    }
    setForm({ ...form, options: [...form.options, trimmed] });
    setNewOption("");
  }

  function removeOption(index: number) {
    setForm({ ...form, options: form.options.filter((_, i) => i !== index) });
  }

  async function handleSave() {
    if (!form.title.trim()) {
      showToast("El título de la pregunta es requerido", "error");
      return;
    }

    const selectedType = questionTypes.find((t) => t.value === form.type);
    const isDeptSelect = form.type === "DEPARTMENT_SELECT";
    const isCountrySelect = form.type === "COUNTRY_SELECT";
    const isNationalitySelect = form.type === "NATIONALITY_SELECT";

    if (isDeptSelect && !editingQuestion) {
      const alreadyExists = survey?.questions?.some((q: any) => q.type === "DEPARTMENT_SELECT");
      if (alreadyExists) {
        showToast("Solo puede haber una pregunta de Selección de Departamento por encuesta", "error");
        return;
      }
    }

    const needsOptions = selectedType?.hasOptions && !selectedType?.autoOptions;
    if (needsOptions && form.options.length < 2) {
      showToast("Agrega al menos 2 opciones", "error");
      return;
    }

    const payload: Record<string, any> = {
      title: form.title.trim(),
      type: form.type,
      required: form.required,
      description: form.description.trim() || null,
    };

    if (isDeptSelect) {
      payload.options = [...COMPANY_DEPARTMENTS, "Prefiero no decir"];
    } else if (isCountrySelect) {
      payload.options = COUNTRY_OPTIONS;
    } else if (isNationalitySelect) {
      payload.options = NATIONALITY_OPTIONS;
    } else if (needsOptions) {
      payload.options = form.options;
    }
    if (form.type === "RATING" || form.type === "SCALE") {
      payload.minValue = form.minValue ? parseInt(form.minValue as string) : 1;
      payload.maxValue = form.maxValue ? parseInt(form.maxValue as string) : 5;
      payload.minLabel = form.minLabel || null;
      payload.maxLabel = form.maxLabel || null;
    }

    if (savingQuestion) return;
    setSavingQuestion(true);
    try {
      if (editingQuestion) {
        const qs = new URLSearchParams({ questionId: editingQuestion.id });
        const response = await fetch(`/api/surveys/${surveyId}/questions?${qs}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error("Failed to update");
        showToast("Pregunta actualizada", "success");
      } else {
        const response = await fetch(`/api/surveys/${surveyId}/questions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error("Failed to create");
        showToast("Pregunta agregada", "success");
      }
      await fetchSurvey();
      setShowModal(false);
    } catch (error) {
      showToast("Error al guardar la pregunta", "error");
    } finally {
      setSavingQuestion(false);
    }
  }

  async function handleDelete(questionId: string) {
    if (!confirm("¿Eliminar esta pregunta?")) return;
    setDeleting(questionId);
    try {
      const qs = new URLSearchParams({ questionId });
      const response = await fetch(`/api/surveys/${surveyId}/questions?${qs}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Failed to delete");
      showToast("Pregunta eliminada", "success");
      await fetchSurvey();
    } catch (error) {
      showToast("Error al eliminar la pregunta", "error");
    } finally {
      setDeleting(null);
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || !survey) return;

    const oldIndex = survey.questions.findIndex((q) => q.id === active.id);
    const newIndex = survey.questions.findIndex((q) => q.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(survey.questions, oldIndex, newIndex);
    setSurvey({ ...survey, questions: reordered });

    try {
      const response = await fetch(`/api/surveys/${surveyId}/questions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: reordered.map((q) => q.id) }),
      });
      if (!response.ok) throw new Error("Failed to reorder");
      const updatedQuestions = await response.json();
      if (Array.isArray(updatedQuestions)) {
        setSurvey((prev) => prev ? { ...prev, questions: updatedQuestions } : prev);
      }
    } catch (error) {
      showToast("Error al reordenar", "error");
      await fetchSurvey();
    }
  }

  async function handlePublish() {
    try {
      const response = await fetch(`/api/surveys/${surveyId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublished: !survey!.isPublished }),
      });
      if (!response.ok) throw new Error("Failed");
      await fetchSurvey();
      showToast(survey!.isPublished ? "Encuesta despublicada" : "Encuesta publicada", "success");
    } catch (error) {
      showToast("Error al cambiar estado", "error");
    }
  }

  async function handleSaveThreshold(value: number) {
    setSavingThreshold(true);
    try {
      const response = await fetch(`/api/surveys/${surveyId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participationThreshold: value }),
      });
      if (!response.ok) throw new Error("Failed");
      setSurvey((prev) => prev ? { ...prev, participationThreshold: value } : prev);
      showToast("Umbral de participación guardado", "success");
    } catch (error) {
      showToast("Error al guardar el umbral", "error");
    } finally {
      setSavingThreshold(false);
    }
  }

  if (loading) return <LoadingSpinner text="Cargando encuesta..." />;
  if (!survey) return null;

  const selectedType = questionTypes.find((t) => t.value === form.type);

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-blue-50/30 py-8 px-6">
      <div className="mx-auto max-w-4xl">
        {/* Header */}
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-8 shadow-sm">
            <div className="flex items-start justify-between gap-6">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-3 mb-2">
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    survey.isPublished
                      ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                      : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                  }`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${survey.isPublished ? "bg-emerald-500" : "bg-amber-500"}`} />
                    {survey.isPublished ? "Publicada" : "Borrador"}
                  </span>
                </div>
                <h1 className="text-2xl font-bold text-slate-900 truncate">{survey.title}</h1>
                {survey.description && (
                  <p className="mt-2 text-slate-500 line-clamp-2">{survey.description}</p>
                )}
                <div className="mt-3 flex items-center gap-4 text-sm text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" /></svg>
                    {survey.questions.length} {survey.questions.length === 1 ? "pregunta" : "preguntas"}
                  </span>
                </div>
                {survey.questions.some((q) => q.type === "DEPARTMENT_SELECT") && (
                  <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200/70 bg-slate-50/80 p-3">
                    <span className="text-sm font-semibold text-slate-700">Visibilidad de resultados</span>
                    <select
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0d7377]/30"
                      value={survey.participationThreshold ?? 100}
                      disabled={savingThreshold}
                      onChange={(e) => handleSaveThreshold(Number(e.target.value))}
                    >
                      <option value={0}>Siempre visibles</option>
                      {[100, 95, 90, 85, 80, 70, 60, 50].map((v) => (
                        <option key={v} value={v}>{v}%</option>
                      ))}
                    </select>
                    <p className="text-xs text-slate-400">
                      {survey.participationThreshold === 0
                        ? "Los resultados estarán visibles desde el inicio."
                        : "Los resultados se revelan al alcanzar este % de participación."}
                    </p>
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2 shrink-0">
                <div className="flex flex-wrap gap-2">
                  <Button variant={survey.isPublished ? "success" : "primary"} size="lg" onClick={handlePublish} disabled={survey.questions.length === 0}>
                    {survey.isPublished ? "✓ Publicada" : "Publicar"}
                  </Button>
                  <Button variant="primary" size="lg" onClick={openAddModal}>
                    + Agregar Pregunta
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => router.push("/dashboard")}>Volver</Button>
                </div>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Questions List */}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="space-y-4">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={survey.questions.map((q) => q.id)} strategy={verticalListSortingStrategy}>
              <AnimatePresence>
                {survey.questions.map((question, index) => (
                  <SortableQuestion
                    key={question.id}
                    question={question}
                    index={index}
                    onEdit={openEditModal}
                    onDelete={handleDelete}
                    deleting={deleting}
                  />
                ))}
              </AnimatePresence>
            </SortableContext>
          </DndContext>

          {survey.questions.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-300 p-12 text-center text-slate-500">
              <p className="text-lg">Aún no hay preguntas</p>
              <p className="mt-1 text-sm">Agrega la primera pregunta para comenzar</p>
            </div>
          )}
        </motion.div>

      </div>

      {/* Question Modal */}
      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title={editingQuestion ? "Editar Pregunta" : "Nueva Pregunta"}>
        <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-2">
          {/* Title */}
          <div>
            <label className="block text-sm font-medium text-slate-900">Título *</label>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Ej: ¿Cómo fue tu experiencia?"
              className="mt-1 w-full rounded-lg border border-slate-300 px-4 py-2.5 text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-sm font-medium text-slate-900">Descripción</label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Instrucción opcional..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-4 py-2.5 text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Type Selector */}
          <div>
            <label className="block text-sm font-medium text-slate-900 mb-2">Tipo de pregunta</label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {questionTypes.map((type) => (
                <button
                  key={type.value}
                  type="button"
                  onClick={() => setForm({ ...form, type: type.value })}
                  title={type.label}
                  aria-label={type.label}
                  className={`flex items-center justify-start gap-2 rounded-lg border px-3 py-3 text-left text-sm transition ${
                    form.type === type.value
                      ? "border-blue-500 bg-blue-50 text-blue-700 shadow-sm"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <QuestionTypeIcon type={type.value} className="h-5 w-5 shrink-0" />
                  <span className="font-medium">{type.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Options Editor for MULTIPLE_CHOICE / CHECKBOX / DEPARTMENT_SELECT */}
          {selectedType?.hasOptions && form.type === "DEPARTMENT_SELECT" && (
            <div className="rounded-lg border border-teal-200 bg-teal-50 p-4">
              <label className="block text-sm font-medium text-teal-800 mb-2">Opciones (lista fija de la empresa)</label>
              <p className="text-xs text-teal-600 mb-3">Las opciones salen automáticamente de la lista de departamentos de la empresa. Se agrega "Prefiero no decir" al final.</p>
              <div className="space-y-2">
                {COMPANY_DEPARTMENTS.map((dept, i) => (
                  <div key={dept} className="flex items-center gap-2 bg-white rounded-lg border border-teal-200 px-3 py-2">
                    <span className="text-sm text-teal-400 w-5">{i + 1}.</span>
                    <span className="flex-1 text-sm text-slate-900">{dept}</span>
                    {isPrivateDepartment(dept) && (
                      <span className="text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded whitespace-nowrap">Anónimo (&lt;5)</span>
                    )}
                  </div>
                ))}
                <div className="flex items-center gap-2 bg-white rounded-lg border border-teal-200 px-3 py-2">
                  <span className="text-sm text-teal-400 w-5">{COMPANY_DEPARTMENTS.length + 1}.</span>
                  <span className="flex-1 text-sm text-slate-500 italic">Prefiero no decir</span>
                </div>
              </div>
            </div>
          )}
          {(form.type === "COUNTRY_SELECT" || form.type === "NATIONALITY_SELECT") && (
            <div className="rounded-lg border border-teal-200 bg-teal-50 p-4">
              <label className="block text-sm font-medium text-teal-800 mb-2">
                Lista global en español
              </label>
              <p className="text-xs text-teal-700">
                {form.type === "COUNTRY_SELECT"
                  ? `${COUNTRY_OPTIONS.length} países`
                  : `${NATIONALITY_OPTIONS.length} nacionalidades`}{" "}
                se agregan automáticamente; no tienes que escribir las opciones.
              </p>
              <p className="mt-2 text-xs text-teal-700">
                Ejemplos: {(form.type === "COUNTRY_SELECT" ? COUNTRY_OPTIONS : NATIONALITY_OPTIONS).slice(0, 6).join(", ")}…
              </p>
            </div>
          )}
          {selectedType?.hasOptions && !selectedType.autoOptions && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <label className="block text-sm font-medium text-slate-900 mb-2">Opciones</label>
              {form.options.length > 0 && (
                <div className="space-y-2 mb-3">
                  {form.options.map((opt, i) => (
                    <div key={i} className="flex items-center gap-2 bg-white rounded-lg border border-slate-200 px-3 py-2">
                      <span className="text-sm text-slate-400 w-5">{i + 1}.</span>
                      <span className="flex-1 text-sm text-slate-900">{opt}</span>
                      <button onClick={() => removeOption(i)} className="text-red-400 hover:text-red-600 text-sm font-medium">✕</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newOption}
                  onChange={(e) => setNewOption(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOption(); } }}
                  placeholder="Escribir opción..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                <Button size="sm" onClick={addOption}>+ Agregar</Button>
              </div>
            </div>
          )}

          {/* Rating / Scale Options */}
          {(form.type === "RATING" || form.type === "SCALE") && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-900">Mínimo</label>
                  <input
                    type="number"
                    value={form.minValue}
                    onChange={(e) => setForm({ ...form, minValue: e.target.value })}
                    placeholder="1"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-900">Máximo</label>
                  <input
                    type="number"
                    value={form.maxValue}
                    onChange={(e) => setForm({ ...form, maxValue: e.target.value })}
                    placeholder="5"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-900">Label mínimo</label>
                  <input
                    type="text"
                    value={form.minLabel}
                    onChange={(e) => setForm({ ...form, minLabel: e.target.value })}
                    placeholder="Ej: Muy mal"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-900">Label máximo</label>
                  <input
                    type="text"
                    value={form.maxLabel}
                    onChange={(e) => setForm({ ...form, maxLabel: e.target.value })}
                    placeholder="Ej: Excelente"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Required Toggle */}
          <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <button
              onClick={() => setForm({ ...form, required: !form.required })}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${form.required ? "bg-blue-600" : "bg-slate-300"}`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${form.required ? "translate-x-6" : "translate-x-1"}`} />
            </button>
            <span className="text-sm font-medium text-slate-900">Pregunta requerida</span>
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-2 border-t border-slate-200">
            <Button variant="secondary" fullWidth onClick={() => setShowModal(false)} disabled={savingQuestion}>Cancelar</Button>
            <Button fullWidth onClick={handleSave} loading={savingQuestion} disabled={savingQuestion}>
              {editingQuestion ? "Guardar Cambios" : "Agregar Pregunta"}
            </Button>
          </div>
        </div>
      </Modal>
    </main>
  );
}
