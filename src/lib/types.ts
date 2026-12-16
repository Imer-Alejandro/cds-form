export type QuestionType =
  | "SHORT_TEXT"
  | "LONG_TEXT"
  | "MULTIPLE_CHOICE"
  | "CHECKBOX"
  | "RATING"
  | "SCALE"
  | "DATE"
  | "EMAIL"
  | "NET_PROMOTER_SCORE"
  | "DEPARTMENT_SELECT"
  | "COUNTRY_SELECT"
  | "NATIONALITY_SELECT"
  | "SIGNATURE";

export interface SurveyQuestion {
  id: string;
  title: string;
  description?: string;
  type: QuestionType;
  required: boolean;
  order: number;
  options?: string[];
  minValue?: number;
  maxValue?: number;
  minLabel?: string;
  maxLabel?: string;
}

export interface SurveyResponse {
  [questionId: string]: string | string[] | number | SignatureResponse;
}

export interface SignatureResponse {
  name: string;
  imageData: string;
}

export interface DashboardStats {
  totalResponses: number;
  completedResponses: number;
  abandonedResponses: number;
  completionRate: number;
  averageCompletionTime?: number;
}

export interface SurveyFilter {
  status?: "DRAFT" | "PUBLISHED" | "ARCHIVED" | "CLOSED";
  search?: string;
  department?: string;
  sortBy?: "createdAt" | "updatedAt" | "responses";
  sortOrder?: "asc" | "desc";
}
