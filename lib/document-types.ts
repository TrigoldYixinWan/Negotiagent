export type DocumentVisibility = 'public' | 'only_me';

export type DocumentItem = {
  id: string;
  name: string;
  fileType: string;
  mimeType: string;
  sizeBytes: number;
  enabled: boolean;
  chunkCount: number;
  status: string;
  visibility: DocumentVisibility;
  createdAt: number;
  updatedAt: number;
  preview: string;
  extractedText?: string;
  isDemo?: boolean;
  category?: string;
};

export type RagSource = {
  documentId: string;
  documentName: string;
  position: number;
  content: string;
  visibility: DocumentVisibility;
  score: number;
};

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: RagSource[];
  mode?: 'llm' | 'retrieval';
};
