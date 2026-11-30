import React, { useState, useEffect, useRef } from 'react';
import { CertificateTemplateConfig, Certificate, CertificateCustomElement } from '../types';
import { 
  getAllCertificateTemplates, 
  subscribeToCertificateTemplates,
  saveCertificateTemplate, 
  setActiveCertificateTemplate, 
  deleteCertificateTemplate,
  DEFAULT_TEMPLATES,
  populateCertificatePlaceholders,
  resolvePlaceholderValue,
  isSignaturePlaceholderTag,
  isQrPlaceholderTag,
  normalizePlaceholderTag,
  STANDARD_SLIDE_PLACEHOLDER_PRESETS
} from '../services/certificateTemplateService';
import { 
  Award, 
  Upload, 
  Save, 
  CheckCircle2, 
  Eye, 
  Sparkles, 
  Palette, 
  Type, 
  ShieldCheck, 
  Image as ImageIcon, 
  Check, 
  Trash2, 
  Plus, 
  Minus,
  RotateCcw,
  Sliders,
  Layers,
  FileSpreadsheet,
  Square,
  Move,
  Link,
  QrCode,
  PenTool,
  ExternalLink,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Bold
} from 'lucide-react';
import { processSignatureImageFile, generateScriptSignatureDataUrl } from '../utils/signatureUtils';
import { importFromGoogleSlide, SlideAuthError } from '../services/googleSlidesService';
import {
  MAIN_ADMIN_EMAIL,
  WorkspaceRedirectStartedError,
  authorizeGoogleWorkspacePopup,
  getWorkspaceAuthToken
} from '../services/googleWorkspaceAuth';
import { PlaceholdersModal } from './PlaceholdersModal';

interface CertificateDesignerProps {
  adminUid: string;
  adminEmail: string;
}

export const CertificateDesigner: React.FC<CertificateDesignerProps> = ({ adminUid, adminEmail }) => {
  const [templates, setTemplates] = useState<CertificateTemplateConfig[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [activeConfig, setActiveConfig] = useState<CertificateTemplateConfig>(DEFAULT_TEMPLATES[0]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [isSyncingSlide, setIsSyncingSlide] = useState(false);
  const [slideSyncStatus, setSlideSyncStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isPlaceholdersModalOpen, setIsPlaceholdersModalOpen] = useState(false);
  const selectedIdRef = useRef<string>('');
  const isDirtyRef = useRef<boolean>(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [sampleSigUrl] = useState<string>(() =>
    typeof document !== 'undefined' ? generateScriptSignatureDataUrl('Priya Sharma') : ''
  );

  const loadTemplates = async (forceRefreshActive = false) => {
    const list = await getAllCertificateTemplates();
    setTemplates(list);
    const currentId = selectedIdRef.current;
    const matched = (!forceRefreshActive && currentId ? list.find(t => t.id === currentId) : null)
      || list.find(t => t.isActive)
      || list[0]
      || DEFAULT_TEMPLATES[0];
    selectedIdRef.current = matched.id;
    setSelectedTemplateId(matched.id);
    if (!isDirtyRef.current || forceRefreshActive) {
      setActiveConfig(matched);
      isDirtyRef.current = false;
    }
  };

  useEffect(() => {
    loadTemplates();
    const unsub = subscribeToCertificateTemplates((list) => {
      setTemplates(list);
      const currentId = selectedIdRef.current;
      const matched = (currentId ? list.find(t => t.id === currentId) : null)
        || list.find(t => t.isActive)
        || list[0];
      if (matched) {
        if (!selectedIdRef.current) {
          selectedIdRef.current = matched.id;
          setSelectedTemplateId(matched.id);
        }
        if (!isDirtyRef.current) {
          setActiveConfig(matched);
        }
      }
    });
    return () => unsub();
  }, []);

  const nudgeSelectedElement = (dx: number, dy: number) => {
    if (!selectedElementId) return;
    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      customElements: (prev.customElements || []).map(el => {
        if (el.id !== selectedElementId) return el;
        const nextX = Math.max(0, Math.min(100, Math.round((el.x + dx) * 10) / 10));
        const nextY = Math.max(0, Math.min(100, Math.round((el.y + dy) * 10) / 10));
        return { ...el, x: nextX, y: nextY };
      })
    }));
  };

  const resizeSelectedElement = (direction: 1 | -1, fast?: boolean) => {
    if (!selectedElementId) return;
    isDirtyRef.current = true;
    const mult = fast ? 3 : 1;
    setActiveConfig(prev => ({
      ...prev,
      customElements: (prev.customElements || []).map(el => {
        if (el.id !== selectedElementId) return el;
        const isSig =
          el.type === 'signature' ||
          (el.type === 'placeholder' && isSignaturePlaceholderTag(el.placeholderTag));
        const isQr =
          el.type === 'qr' ||
          (el.type === 'placeholder' && isQrPlaceholderTag(el.placeholderTag));

        if (isSig) {
          const nextW = Math.max(4, Math.min(40, Math.round(((el.width ?? 12) + direction * 1 * mult) * 10) / 10));
          const nextH = Math.max(2, Math.min(25, Math.round(((el.height ?? 6) + direction * 0.5 * mult) * 10) / 10));
          return { ...el, width: nextW, height: nextH };
        }
        if (el.type === 'image') {
          const nextW = Math.max(4, Math.min(80, Math.round(((el.width ?? 12) + direction * 1.5 * mult) * 10) / 10));
          const nextH = Math.max(4, Math.min(80, Math.round(((el.height ?? 12) + direction * 1.5 * mult) * 10) / 10));
          return { ...el, width: nextW, height: nextH };
        }
        if (isQr) {
          const nextSize = Math.max(28, Math.min(140, Math.round((el.width ?? 56) + direction * 4 * mult)));
          return { ...el, width: nextSize, height: nextSize };
        }
        const nextFont = Math.max(8, Math.min(96, Math.round((el.fontSize || 16) + direction * 1 * mult)));
        return { ...el, fontSize: nextFont };
      })
    }));
  };

  const toggleBoldSelectedElement = () => {
    if (!selectedElementId) return;
    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      customElements: (prev.customElements || []).map(el => {
        if (el.id !== selectedElementId) return el;
        return { ...el, fontWeight: el.fontWeight === 'bold' ? 'normal' : 'bold' };
      })
    }));
  };

  const deleteSelectedElement = () => {
    if (!selectedElementId) return;
    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      customElements: (prev.customElements || []).filter(el => el.id !== selectedElementId)
    }));
    setSelectedElementId(null);
  };

  // Keyboard Arrow Keys positioning, +/- resizing, B bold toggle & Delete for selected placeholder
  useEffect(() => {
    if (!selectedElementId || isPlaceholdersModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 2 : e.altKey ? 0.1 : 0.5;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudgeSelectedElement(dx, dy);
        return;
      }

      if (!e.ctrlKey && !e.metaKey) {
        if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
          e.preventDefault();
          resizeSelectedElement(1, e.altKey);
          return;
        }
        if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          resizeSelectedElement(-1, e.altKey);
          return;
        }
        if (!e.altKey && (e.key === 'b' || e.key === 'B')) {
          e.preventDefault();
          toggleBoldSelectedElement();
          return;
        }
        if (!e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          deleteSelectedElement();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedElementId, isPlaceholdersModalOpen]);

  const handleSelectTemplate = (tpl: CertificateTemplateConfig) => {
    selectedIdRef.current = tpl.id;
    isDirtyRef.current = false;
    setSelectedTemplateId(tpl.id);
    setActiveConfig({ ...tpl });
    setSaveSuccess(false);
    setSaveError(null);
    setSelectedElementId(null);
  };

  const handleCreatePlainBlankTemplate = () => {
    const newId = `tpl_plain_${Date.now()}`;
    const newConfig: CertificateTemplateConfig = {
      id: newId,
      title: 'Blank Certificate (Plain Canvas)',
      type: 'blank_plain',
      backgroundUrl: '',
      elementsMode: 'manual_placed',
      customElements: [
        {
          id: 'el_student_name',
          type: 'placeholder',
          placeholderTag: 'student_name',
          label: 'Student Name',
          x: 50,
          y: 44,
          fontSize: 28,
          fontWeight: 'bold',
          fontFamily: 'serif',
          color: '#1A73E8',
          textAlign: 'center'
        },
        {
          id: 'el_initiative_name',
          type: 'placeholder',
          placeholderTag: 'initiative_name',
          label: 'Initiative / Event',
          x: 50,
          y: 54,
          fontSize: 16,
          fontWeight: '600',
          fontFamily: 'sans',
          color: '#202124',
          textAlign: 'center'
        },
        {
          id: 'el_college',
          type: 'placeholder',
          placeholderTag: 'college_name',
          label: 'College / Institution',
          x: 50,
          y: 60,
          fontSize: 14,
          fontWeight: 'normal',
          fontFamily: 'sans',
          color: '#5F6368',
          textAlign: 'center'
        },
        {
          id: 'el_date',
          type: 'placeholder',
          placeholderTag: 'participation_date',
          label: 'Date',
          x: 20,
          y: 84,
          fontSize: 13,
          fontWeight: '600',
          fontFamily: 'sans',
          color: '#202124',
          textAlign: 'left'
        },
        {
          id: 'el_qr',
          type: 'qr',
          label: 'Verification QR Code',
          x: 50,
          y: 82,
          fontSize: 12,
          color: '#1A73E8',
          textAlign: 'center',
          width: 60,
          height: 60
        },
        {
          id: 'el_sig',
          type: 'signature',
          label: 'CA Signature',
          x: 80,
          y: 84,
          width: 12,
          height: 6,
          fontSize: 13,
          color: '#202124',
          textAlign: 'right'
        }
      ],
      heading: '',
      subheading: '',
      presentationText: '',
      bodyText: '',
      footerNote: '',
      showLogo: false,
      showProgramEmblem: false,
      showBorder: false,
      showQrCode: true,
      showSignature: true,
      signatureTitle: 'Campus Ambassador',
      primaryColor: '#1A73E8',
      fontFamily: 'sans',
      isActive: true,
      updatedAt: new Date().toISOString()
    };

    selectedIdRef.current = newId;
    isDirtyRef.current = true;
    setTemplates(prev => [...prev, newConfig]);
    setSelectedTemplateId(newId);
    setActiveConfig(newConfig);
  };

  const handleBackgroundUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await processSignatureImageFile(file);
      isDirtyRef.current = true;
      setActiveConfig(prev => ({
        ...prev,
        type: 'custom_uploaded',
        backgroundUrl: dataUrl,
        showBorder: false // user requested clean plain without auto decorations
      }));
    } catch (err) {
      console.error('Failed reading certificate background image:', err);
    }
  };

  const handleAddManualElement = (tag: string, label: string, type: 'placeholder' | 'text' | 'qr' | 'signature') => {
    const norm = normalizePlaceholderTag(tag);
    const preset = STANDARD_SLIDE_PLACEHOLDER_PRESETS.find(p => {
      const pNorm = normalizePlaceholderTag(p.tag);
      if (pNorm === norm) return true;
      if (pNorm === 'name' && norm === 'student_name') return true;
      if (pNorm === 'event' && norm === 'initiative_name') return true;
      if (pNorm === 'university' && norm === 'college_name') return true;
      if (pNorm === 'date' && norm === 'participation_date') return true;
      return false;
    });

    const isSig = type === 'signature' || (type === 'placeholder' && isSignaturePlaceholderTag(tag));
    const newEl: CertificateCustomElement = {
      id: `el_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type,
      label,
      placeholderTag: type === 'placeholder' ? tag : undefined,
      customText: type === 'text' ? 'Custom Text Box' : undefined,
      x: preset ? preset.x : 50,
      y: preset ? preset.y : 50,
      width: isSig ? (preset?.width ?? 12) : preset?.width,
      height: isSig ? (preset?.height ?? 6) : preset?.height,
      fontSize: preset ? preset.fontSize : 16,
      fontWeight: preset ? preset.fontWeight : '600',
      fontFamily: preset ? preset.fontFamily : 'sans',
      color: preset ? preset.color : '#202124',
      textAlign: 'center'
    };

    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      elementsMode: 'manual_placed',
      customElements: [...(prev.customElements || []), newEl]
    }));
    setSelectedElementId(newEl.id);
  };

  const handleAddAllStandardPlaceholders = () => {
    const existing = activeConfig.customElements || [];
    const existingNorms = new Set(
      existing
        .filter(e => e.type === 'placeholder' && e.placeholderTag)
        .map(e => normalizePlaceholderTag(e.placeholderTag))
    );

    const toAdd: CertificateCustomElement[] = [];
    STANDARD_SLIDE_PLACEHOLDER_PRESETS.forEach((preset, idx) => {
      const pNorm = normalizePlaceholderTag(preset.tag);
      const aliasPresent =
        existingNorms.has(pNorm) ||
        (pNorm === 'name' && existingNorms.has('student_name')) ||
        (pNorm === 'event' && existingNorms.has('initiative_name')) ||
        (pNorm === 'university' && existingNorms.has('college_name')) ||
        (pNorm === 'date' && existingNorms.has('participation_date'));

      if (!aliasPresent) {
        toAdd.push({
          id: `el_std_${Date.now()}_${idx}`,
          type: 'placeholder',
          label: preset.label,
          placeholderTag: preset.tag,
          x: preset.x,
          y: preset.y,
          width: preset.width,
          height: preset.height,
          fontSize: preset.fontSize,
          fontWeight: preset.fontWeight,
          fontFamily: preset.fontFamily,
          color: preset.color,
          textAlign: 'center'
        });
      }
    });

    if (toAdd.length === 0) return;

    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      elementsMode: 'manual_placed',
      customElements: [...(prev.customElements || []), ...toAdd]
    }));
    setSelectedElementId(toAdd[0].id);
  };

  const handleUpdateElement = (id: string, updates: Partial<CertificateCustomElement>) => {
    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      customElements: (prev.customElements || []).map(el => el.id === id ? { ...el, ...updates } : el)
    }));
  };

  const handleDeleteElement = (id: string) => {
    isDirtyRef.current = true;
    setActiveConfig(prev => ({
      ...prev,
      customElements: (prev.customElements || []).filter(el => el.id !== id)
    }));
    if (selectedElementId === id) setSelectedElementId(null);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveSuccess(false);
    setSaveError(null);
    try {
      await saveCertificateTemplate(activeConfig, adminUid, adminEmail);
      isDirtyRef.current = false;
      await loadTemplates(true);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3500);
    } catch (err: any) {
      console.error('Failed saving certificate template:', err);
      setSaveError(err?.message || 'Failed saving certificate template to Firestore.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSyncFromGoogleSlide = async () => {
    const url = (activeConfig.googleSlideUrl || '').trim();
    if (!url) {
      setSlideSyncStatus({
        type: 'error',
        message: 'Please paste a Google Slides presentation URL first.'
      });
      return;
    }

    setIsSyncingSlide(true);
    setSlideSyncStatus(null);

    try {
      let token = getWorkspaceAuthToken();
      if (!token) {
        const authRes = await authorizeGoogleWorkspacePopup(adminEmail || MAIN_ADMIN_EMAIL, {
          allowRedirectFallback: true,
          returnTab: 'designer'
        });
        token = authRes.accessToken;
      }

      let imported;
      try {
        imported = await importFromGoogleSlide(url, token);
      } catch (err) {
        if (err instanceof SlideAuthError) {
          const authRes = await authorizeGoogleWorkspacePopup(adminEmail || MAIN_ADMIN_EMAIL, {
            allowRedirectFallback: true,
            returnTab: 'designer'
          });
          imported = await importFromGoogleSlide(url, authRes.accessToken);
        } else {
          throw err;
        }
      }

      isDirtyRef.current = true;
      setActiveConfig(prev => ({
        ...prev,
        type: 'custom_uploaded',
        elementsMode: 'manual_placed',
        showBorder: false,
        showLogo: false,
        backgroundUrl: imported.backgroundUrl || '',
        backgroundColor: imported.backgroundColor || '#FFFFFF',
        customElements: imported.customElements
      }));

      setSelectedElementId(imported.customElements[0]?.id || null);
      setSlideSyncStatus({
        type: 'success',
        message: `Synced from "${imported.presentationTitle || 'Google Slide'}": copied ${imported.elementCount} element(s), font styles, colors${imported.hasBackground ? ', and slide background' : ''}. Click "Save Template" to apply!`
      });
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        setSlideSyncStatus({
          type: 'success',
          message: 'Redirecting to Google for mobile authentication...'
        });
        return;
      }
      setSlideSyncStatus({
        type: 'error',
        message: err.message || 'Could not import from Google Slide.'
      });
    } finally {
      setIsSyncingSlide(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string, templateTitle: string) => {
    if (!window.confirm(`Are you sure you want to permanently delete template "${templateTitle}"? Only Super Admin can perform this action.`)) {
      return;
    }
    try {
      await deleteCertificateTemplate(templateId, adminUid, adminEmail);
      await loadTemplates();
    } catch (err: any) {
      alert(`Could not delete template: ${err.message}`);
    }
  };

  // Sample values for real-time live preview
  const sampleValues = {
    student_name: 'Alex Rivera',
    initiative_name: 'Google Cloud & AI Innovation Summit 2026',
    college_name: 'Stanford University',
    semester: 'Semester 6',
    participation_date: '2026-11-10',
    certificate_id: 'GSAP-2026-CA001-A9F82',
    ca_name: 'Priya Sharma'
  };

  const selectedElement = (activeConfig.customElements || []).find(e => e.id === selectedElementId);

  return (
    <div className="space-y-6">
      
      {/* Top Banner & Control Actions */}
      <div className="bg-white p-6 rounded-2xl border border-gray-200 shadow-xs flex items-center justify-between flex-wrap gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl border border-blue-100">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-gray-900">
                Plain Certificate & Manual Textbox / Placemarker Designer
              </h2>
              <p className="text-xs text-gray-500">
                Upload plain/blank certificates, add custom manual textboxes & placeholders anywhere on canvas, or sync Google Slides/Sheets.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-2.5 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setIsPlaceholdersModalOpen(true)}
            className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold rounded-xl transition flex items-center shadow-2xs"
          >
            <Type className="w-4 h-4 mr-1.5 text-indigo-600" />
            Add Placeholders
          </button>

          <button
            type="button"
            onClick={handleCreatePlainBlankTemplate}
            className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold rounded-xl transition flex items-center shadow-2xs"
          >
            <Square className="w-4 h-4 mr-1.5 text-emerald-600" />
            + New Plain Blank Canvas
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center disabled:opacity-50"
          >
            <Save className="w-4 h-4 mr-1.5" />
            {isSaving ? 'Saving Template...' : 'Save Template'}
          </button>
        </div>
      </div>

      {saveSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center space-x-2 text-xs text-emerald-800 animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Certificate template saved permanently in Firestore! Every dashboard and verification page now shows this exact layout.</span>
        </div>
      )}

      {saveError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between text-xs text-red-800 animate-in fade-in">
          <span>{saveError}</span>
          <button type="button" onClick={() => setSaveError(null)} className="font-bold text-red-700 ml-3">✕</button>
        </div>
      )}

      {/* Template Selector Library Bar */}
      <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-xs flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center space-x-3 overflow-x-auto flex-1">
          <span className="text-xs font-bold text-gray-500 uppercase tracking-wider shrink-0">
            Template Library:
          </span>
          <div className="flex items-center space-x-2">
            {templates.map(tpl => (
              <button
                key={tpl.id}
                onClick={() => handleSelectTemplate(tpl)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center space-x-2 shrink-0 border ${
                  selectedTemplateId === tpl.id
                    ? 'bg-blue-50 text-blue-700 border-blue-300 shadow-2xs'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                <Award className={`w-3.5 h-3.5 ${selectedTemplateId === tpl.id ? 'text-blue-600' : 'text-gray-400'}`} />
                <span>{tpl.title}</span>
                {tpl.isActive && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-emerald-100 text-emerald-800">
                    Active
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Super Admin Delete Option */}
        {templates.length > 1 && (
          <button
            type="button"
            onClick={() => handleDeleteTemplate(activeConfig.id, activeConfig.title)}
            className="px-3 py-1.5 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 border border-red-200 rounded-xl transition flex items-center shrink-0 font-semibold"
            title="Super Admin: Delete this template"
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" />
            Delete Template
          </button>
        )}
      </div>

      {/* Editor Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Manual Textbox & Background Controls (5 cols) */}
        <div className="lg:col-span-5 space-y-5">
          
          {/* Section 1: Template Settings & Background Upload */}
          <div className="bg-white p-5 rounded-2xl border border-gray-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <span className="text-xs font-bold text-gray-800 flex items-center">
                <Sliders className="w-4 h-4 text-blue-600 mr-1.5" />
                Template Identity & Activation
              </span>
              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeConfig.isActive}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setActiveConfig(prev => ({ ...prev, isActive: e.target.checked }));
                  }}
                  className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4"
                />
                <span className="text-xs font-bold text-emerald-700">
                  Set as Active
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Template Name
              </label>
              <input
                type="text"
                value={activeConfig.title}
                onChange={(e) => {
                  isDirtyRef.current = true;
                  setActiveConfig(prev => ({ ...prev, title: e.target.value }));
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs sm:text-sm focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            {/* Base Type: Plain Blank Canvas vs Upload Custom Background vs Standard */}
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">
                Certificate Canvas Type
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    isDirtyRef.current = true;
                    setActiveConfig(prev => ({ ...prev, type: 'blank_plain', elementsMode: 'manual_placed', showBorder: false, showLogo: false }));
                  }}
                  className={`p-2 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center space-y-1 transition ${
                    activeConfig.type === 'blank_plain'
                      ? 'border-blue-600 bg-blue-50 text-blue-700 font-bold'
                      : 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Square className="w-4 h-4" />
                  <span>Plain Blank</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    isDirtyRef.current = true;
                    setActiveConfig(prev => ({ ...prev, type: 'custom_uploaded', elementsMode: 'manual_placed', showBorder: false }));
                  }}
                  className={`p-2 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center space-y-1 transition ${
                    activeConfig.type === 'custom_uploaded'
                      ? 'border-blue-600 bg-blue-50 text-blue-700 font-bold'
                      : 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload Image</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    isDirtyRef.current = true;
                    setActiveConfig(prev => ({ ...prev, type: 'standard_google', elementsMode: 'auto_layout', showBorder: true, showLogo: true }));
                  }}
                  className={`p-2 rounded-xl border text-[11px] font-semibold flex flex-col items-center justify-center space-y-1 transition ${
                    activeConfig.type === 'standard_google'
                      ? 'border-blue-600 bg-blue-50 text-blue-700 font-bold'
                      : 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Google Quad</span>
                </button>
              </div>
            </div>

            {/* Auto-Layout Signature Size Control (when Google Quad auto-layout is selected) */}
            {activeConfig.elementsMode !== 'manual_placed' && activeConfig.type === 'standard_google' && (
              <div className="p-3.5 bg-amber-50/60 border border-amber-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-gray-800">
                  <span>Authorized Signature Size</span>
                  <span className="text-blue-600 font-mono">{activeConfig.signatureScale ?? 100}%</span>
                </div>
                <input
                  type="range"
                  min="50"
                  max="200"
                  step="5"
                  value={activeConfig.signatureScale ?? 100}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setActiveConfig(prev => ({ ...prev, signatureScale: Number(e.target.value) }));
                  }}
                  className="w-full accent-blue-600"
                />
                <div className="flex justify-between text-[10px] text-gray-500">
                  <span>50% (Compact)</span>
                  <span>100% (Default)</span>
                  <span>200% (Large)</span>
                </div>
              </div>
            )}

            {/* Background Upload & Solid Color Field */}
            {(activeConfig.type === 'custom_uploaded' || activeConfig.type === 'blank_plain') && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <span className="text-xs font-bold text-gray-800 block">
                  Certificate Background Image & Color
                </span>
                <p className="text-[11px] text-gray-500">
                  Upload a certificate background image or pick/copy a background color from Google Slides.
                </p>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center space-x-2">
                    <label className="cursor-pointer px-3 py-1.5 bg-white text-blue-700 border border-blue-300 rounded-lg text-xs font-bold hover:bg-blue-50 transition shadow-2xs flex items-center space-x-1.5">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Background</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        className="hidden"
                        onChange={handleBackgroundUpload}
                      />
                    </label>
                    {activeConfig.backgroundUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          isDirtyRef.current = true;
                          setActiveConfig(prev => ({ ...prev, backgroundUrl: '' }));
                        }}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Remove Image
                      </button>
                    )}
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <span className="text-[11px] font-semibold text-gray-600">Bg Color:</span>
                    <input
                      type="color"
                      value={activeConfig.backgroundColor || '#FFFFFF'}
                      onChange={(e) => {
                        isDirtyRef.current = true;
                        setActiveConfig(prev => ({ ...prev, backgroundColor: e.target.value }));
                      }}
                      className="w-8 h-7 rounded border border-gray-300 bg-white cursor-pointer p-0.5"
                      title="Certificate Background Color"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Google Slides Full Sync (Background, Font, Color & Placeholders) */}
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-blue-900 flex items-center">
                  <FileSpreadsheet className="w-4 h-4 mr-1.5 text-blue-600" />
                  Google Slides Full Certificate Sync
                </span>
                <span className="text-[10px] bg-blue-200/80 text-blue-900 font-bold px-2 py-0.5 rounded-full">
                  Live Slides API
                </span>
              </div>

              <p className="text-[11px] text-gray-600 leading-relaxed">
                Paste your Google Slides URL containing <code className="bg-white px-1 py-0.5 rounded border border-blue-200 text-blue-700">{'{{name}}'}</code>, <code className="bg-white px-1 py-0.5 rounded border border-blue-200 text-blue-700">{'{{event}}'}</code>, <code className="bg-white px-1 py-0.5 rounded border border-blue-200 text-blue-700">{'{{university}}'}</code>, <code className="bg-white px-1 py-0.5 rounded border border-blue-200 text-blue-700">{'{{sign}}'}</code>, <code className="bg-white px-1 py-0.5 rounded border border-blue-200 text-blue-700">{'{{date}}'}</code>, or <code className="bg-white px-1 py-0.5 rounded border border-blue-200 text-blue-700">{'{{CA Name}}'}</code>. Copies placeholders, font family, font colors, and slide background.
              </p>

              <div>
                <label className="block text-[11px] font-bold text-gray-700 mb-1">
                  Google Slides Presentation URL:
                </label>
                <div className="flex items-center space-x-2">
                  <input
                    type="url"
                    value={activeConfig.googleSlideUrl || ''}
                    onChange={(e) => {
                      isDirtyRef.current = true;
                      setActiveConfig(prev => ({ ...prev, googleSlideUrl: e.target.value }));
                    }}
                    placeholder="https://docs.google.com/presentation/d/..."
                    className="flex-1 px-3 py-1.5 bg-white border border-blue-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden font-mono"
                  />
                  {activeConfig.googleSlideUrl && (
                    <a
                      href={activeConfig.googleSlideUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 bg-white border border-blue-200 hover:bg-blue-100 rounded-xl text-blue-600 text-xs font-semibold flex items-center transition"
                      title="Open linked Google Slide"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>

              {/* Sync Slide Button */}
              <div className="pt-1 flex items-center justify-between flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSyncFromGoogleSlide}
                  disabled={isSyncingSlide}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-2xs transition flex items-center space-x-1.5 disabled:opacity-50"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isSyncingSlide ? 'animate-spin' : ''}`} />
                  <span>{isSyncingSlide ? 'Copying from Google Slide...' : 'Copy Slide (Placeholders, Font, Color & Background)'}</span>
                </button>
              </div>

              {slideSyncStatus && (
                <div
                  className={`p-2.5 rounded-xl text-[11px] border ${
                    slideSyncStatus.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {slideSyncStatus.message}
                </div>
              )}
            </div>
          </div>

          {/* Section 2: Manual Textbox & Placeholder Placemarkers */}
          <div className="bg-white p-5 rounded-2xl border border-gray-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <span className="text-xs font-bold text-gray-800 flex items-center">
                <Type className="w-4 h-4 text-blue-600 mr-1.5" />
                Placeholders & Text Boxes on Certificate
              </span>
              <span className="text-[10px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full">
                {(activeConfig.customElements || []).length} Elements
              </span>
            </div>

            <p className="text-[11px] text-gray-500">
              Click any element below to add it to your certificate canvas, then adjust its position, font size, and color.
            </p>

            {/* 1-Click Standard Slide Placeholders Bundle */}
            <button
              type="button"
              onClick={handleAddAllStandardPlaceholders}
              className="w-full py-2 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1.5"
            >
              <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span>+ Add All 6 Standard Placeholders (name, event, university, sign, date, CA Name)</span>
            </button>

            {/* Quick Add Buttons */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleAddManualElement('name', '{{name}}', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>+ {'{{name}}'} (Student)</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('event', '{{event}}', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>+ {'{{event}}'} (Initiative)</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('university', '{{university}}', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>+ {'{{university}}'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('sign', '{{sign}}', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <PenTool className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>+ {'{{sign}}'} (Signature)</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('date', '{{date}}', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>+ {'{{date}}'} (Date)</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('CA Name', '{{CA Name}}', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>+ {'{{CA Name}}'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('certificate_id', 'Certificate ID', 'placeholder')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>+ Certificate ID</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('', 'Custom Text Box', 'text')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>+ Custom Text Box</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('', 'QR Code', 'qr')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <QrCode className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                <span>+ Verification QR</span>
              </button>

              <button
                type="button"
                onClick={() => handleAddManualElement('', 'CA Signature Block', 'signature')}
                className="p-2 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-bold text-left transition flex items-center space-x-1.5"
              >
                <PenTool className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>+ Signature Block</span>
              </button>
            </div>

            {/* Direct Input for Any Custom User Placeholder Tag */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
              <span className="text-[11px] font-bold text-gray-700 block">
                Type Any Custom Placeholder to Add:
              </span>
              <div className="flex items-center space-x-1.5">
                <div className="relative flex-1">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 font-mono text-xs">{'{{'}</span>
                  <input
                    type="text"
                    id="designer-custom-tag-input"
                    placeholder="e.g. roll_no, grade, badge"
                    className="w-full pl-6 pr-6 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-mono focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const val = (e.currentTarget.value || '').trim();
                        if (val) {
                          const clean = val.replace(/[{}]/g, '').trim();
                          handleAddManualElement(clean, `{{${clean}}}`, 'placeholder');
                          e.currentTarget.value = '';
                        }
                      }
                    }}
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 font-mono text-xs">{'}}'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById('designer-custom-tag-input') as HTMLInputElement | null;
                    if (el && el.value.trim()) {
                      const clean = el.value.replace(/[{}]/g, '').trim();
                      handleAddManualElement(clean, `{{${clean}}}`, 'placeholder');
                      el.value = '';
                    }
                  }}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition shrink-0"
                >
                  + Add
                </button>
              </div>
            </div>

            {/* Selected Element Editor Panel */}
            {selectedElement ? (
              <div className="p-4 bg-blue-50/40 border border-blue-200 rounded-2xl space-y-3 animate-in fade-in">
                <div className="flex items-center justify-between pb-2 border-b border-blue-100">
                  <span className="text-xs font-bold text-blue-900">
                    Editing: {selectedElement.label || selectedElement.type}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteElement(selectedElement.id)}
                    className="text-red-600 hover:text-red-800 text-xs flex items-center"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Delete
                  </button>
                </div>

                {selectedElement.type === 'text' && (
                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 mb-1">
                      Text Box Content
                    </label>
                    <input
                      type="text"
                      value={selectedElement.customText || ''}
                      onChange={(e) => handleUpdateElement(selectedElement.id, { customText: e.target.value })}
                      className="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs"
                    />
                  </div>
                )}

                {/* X & Y Sliders */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] font-semibold text-gray-600 mb-1">
                      <span>Horizontal (X):</span>
                      <span>{selectedElement.x}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="0.1"
                      value={selectedElement.x}
                      onChange={(e) => handleUpdateElement(selectedElement.id, { x: Number(e.target.value) })}
                      className="w-full accent-blue-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] font-semibold text-gray-600 mb-1">
                      <span>Vertical (Y):</span>
                      <span>{selectedElement.y}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="0.1"
                      value={selectedElement.y}
                      onChange={(e) => handleUpdateElement(selectedElement.id, { y: Number(e.target.value) })}
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>

                {/* Keyboard Arrow Keys, +/- Resize & Quick Nudge Pad */}
                <div className="p-2.5 bg-white/80 border border-blue-200/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="text-[10px] text-gray-600 leading-snug">
                    <span className="font-bold text-blue-900 block">Keyboard Controls Enabled</span>
                    <span>
                      Move: <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">↑</kbd> <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">↓</kbd> <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">←</kbd> <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">→</kbd> · Size: <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">+</kbd> / <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">-</kbd> · Bold: <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">B</kbd> · Remove: <kbd className="px-1 py-0.2 bg-gray-100 border border-gray-300 rounded font-mono">Del</kbd>
                    </span>
                  </div>
                  <div className="flex items-center space-x-1.5 shrink-0">
                    <div className="flex items-center space-x-0.5 pr-1.5 border-r border-blue-200">
                      <button
                        type="button"
                        onClick={toggleBoldSelectedElement}
                        className={`p-1.5 rounded-lg border transition ${
                          selectedElement.fontWeight === 'bold'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 border-gray-200'
                        }`}
                        title="Toggle Bold (B key)"
                      >
                        <Bold className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => resizeSelectedElement(-1)}
                        className="p-1.5 bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 rounded-lg border border-gray-200 transition"
                        title="Decrease Size (- key)"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => resizeSelectedElement(1)}
                        className="p-1.5 bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 rounded-lg border border-gray-200 transition"
                        title="Increase Size (+ key)"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => nudgeSelectedElement(-0.5, 0)}
                      className="p-1.5 bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 rounded-lg border border-gray-200 transition"
                      title="Move Left (-0.5%)"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                    <div className="flex flex-col space-y-1">
                      <button
                        type="button"
                        onClick={() => nudgeSelectedElement(0, -0.5)}
                        className="p-1 bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 rounded-lg border border-gray-200 transition"
                        title="Move Up (-0.5%)"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeSelectedElement(0, 0.5)}
                        className="p-1 bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 rounded-lg border border-gray-200 transition"
                        title="Move Down (+0.5%)"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => nudgeSelectedElement(0.5, 0)}
                      className="p-1.5 bg-slate-100 hover:bg-blue-100 text-gray-700 hover:text-blue-700 rounded-lg border border-gray-200 transition"
                      title="Move Right (+0.5%)"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Signature Size Sliders & Presets (shown for {{sign}} or Signature Block) */}
                {(selectedElement.type === 'signature' ||
                  (selectedElement.type === 'placeholder' && isSignaturePlaceholderTag(selectedElement.placeholderTag))) && (
                  <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-amber-950 flex items-center">
                        <PenTool className="w-3.5 h-3.5 mr-1.5 text-amber-600" />
                        Signature Size
                      </span>
                      <div className="flex items-center space-x-1">
                        {[
                          { label: 'S', w: 8, h: 4 },
                          { label: 'M', w: 12, h: 6 },
                          { label: 'L', w: 18, h: 9 },
                          { label: 'XL', w: 24, h: 12 }
                        ].map(preset => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              handleUpdateElement(selectedElement.id, { width: preset.w, height: preset.h })
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition ${
                              (selectedElement.width ?? 12) === preset.w && (selectedElement.height ?? 6) === preset.h
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-100'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="flex justify-between text-[11px] font-semibold text-gray-700 mb-1">
                          <span>Width:</span>
                          <span className="font-mono font-bold text-amber-900">{selectedElement.width ?? 12}%</span>
                        </div>
                        <input
                          type="range"
                          min="4"
                          max="40"
                          step="0.5"
                          value={selectedElement.width ?? 12}
                          onChange={(e) => handleUpdateElement(selectedElement.id, { width: Number(e.target.value) })}
                          className="w-full accent-amber-600"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] font-semibold text-gray-700 mb-1">
                          <span>Height:</span>
                          <span className="font-mono font-bold text-amber-900">{selectedElement.height ?? 6}%</span>
                        </div>
                        <input
                          type="range"
                          min="2"
                          max="25"
                          step="0.5"
                          value={selectedElement.height ?? 6}
                          onChange={(e) => handleUpdateElement(selectedElement.id, { height: Number(e.target.value) })}
                          className="w-full accent-amber-600"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Font Size & Color */}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-600 mb-1">
                      Font Size
                    </label>
                    <div className="flex items-center">
                      <button
                        type="button"
                        onClick={() => resizeSelectedElement(-1)}
                        className="px-1.5 h-7 bg-slate-100 hover:bg-blue-100 border border-r-0 border-gray-300 rounded-l-lg text-gray-700 hover:text-blue-700 transition"
                        title="Decrease Size (-)"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min="8"
                        max="96"
                        value={selectedElement.fontSize || 16}
                        onChange={(e) => handleUpdateElement(selectedElement.id, { fontSize: Number(e.target.value) })}
                        className="w-full h-7 px-1.5 bg-white border border-gray-300 text-xs text-center font-semibold focus:outline-hidden"
                      />
                      <button
                        type="button"
                        onClick={() => resizeSelectedElement(1)}
                        className="px-1.5 h-7 bg-slate-100 hover:bg-blue-100 border border-l-0 border-gray-300 rounded-r-lg text-gray-700 hover:text-blue-700 transition"
                        title="Increase Size (+)"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-gray-600 mb-1">
                      Font Color
                    </label>
                    <input
                      type="color"
                      value={selectedElement.color || '#202124'}
                      onChange={(e) => handleUpdateElement(selectedElement.id, { color: e.target.value })}
                      className="w-full h-7 bg-white border border-gray-300 rounded-lg cursor-pointer p-0.5"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-gray-600 mb-1">
                      Align
                    </label>
                    <select
                      value={selectedElement.textAlign || 'center'}
                      onChange={(e: any) => handleUpdateElement(selectedElement.id, { textAlign: e.target.value })}
                      className="w-full px-1.5 py-1 bg-white border border-gray-300 rounded-lg text-xs"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </div>
                </div>

                {/* Font Family & Weight */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-600 mb-1">
                      Font Family {selectedElement.customFontName ? `(${selectedElement.customFontName})` : ''}
                    </label>
                    <select
                      value={selectedElement.fontFamily || 'sans'}
                      onChange={(e: any) => handleUpdateElement(selectedElement.id, { fontFamily: e.target.value, customFontName: undefined })}
                      className="w-full px-2 py-1 bg-white border border-gray-300 rounded-lg text-xs"
                    >
                      <option value="sans">Sans-Serif</option>
                      <option value="serif">Serif (Classic)</option>
                      <option value="mono">Monospace</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-gray-600 mb-1">
                      Font Weight
                    </label>
                    <select
                      value={selectedElement.fontWeight || 'normal'}
                      onChange={(e: any) => handleUpdateElement(selectedElement.id, { fontWeight: e.target.value })}
                      className="w-full px-2 py-1 bg-white border border-gray-300 rounded-lg text-xs"
                    >
                      <option value="normal">Regular</option>
                      <option value="600">Semi-Bold</option>
                      <option value="bold">Bold</option>
                    </select>
                  </div>
                </div>

              </div>
            ) : (
              <p className="text-xs text-center text-gray-400 py-3 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                Click on any textbox in the live certificate preview on the right to select and edit its coordinates and styling.
              </p>
            )}

            {/* List of active elements */}
            <div className="space-y-1 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block">
                Placed Elements (Click to edit):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(activeConfig.customElements || []).map(el => (
                  <button
                    key={el.id}
                    type="button"
                    onClick={() => setSelectedElementId(el.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                      selectedElementId === el.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-gray-100 text-gray-700 border-gray-200 hover:bg-gray-200'
                    }`}
                  >
                    {el.label || el.type} ({el.x}%, {el.y}%)
                  </button>
                ))}
              </div>
            </div>

          </div>

        </div>

        {/* Right Column: Interactive Certificate Canvas Preview (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-xs flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs font-bold text-gray-800 flex items-center">
              <Eye className="w-4 h-4 text-emerald-600 mr-1.5" />
              Live Interactive Certificate Canvas (A4 Landscape)
            </span>
            <span className="text-[11px] text-gray-400 font-medium">
              Click element: Arrow keys move · <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">+</kbd> / <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">-</kbd> resize · <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">B</kbd> bold · <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">Del</kbd> remove
            </span>
          </div>

          {/* Canvas Box */}
          <div
            ref={canvasRef}
            tabIndex={-1}
            className="w-full bg-white rounded-2xl shadow-xl overflow-hidden relative border border-gray-300 transition-all aspect-[1.414/1] p-4 select-none outline-hidden focus:ring-2 focus:ring-blue-400/60"
            style={{
              backgroundImage: activeConfig.backgroundUrl ? `url(${activeConfig.backgroundUrl})` : undefined,
              backgroundSize: '100% 100%',
              backgroundPosition: 'center',
              backgroundColor: activeConfig.backgroundColor || '#FFFFFF',
              boxShadow: '0 10px 40px -10px rgba(0,0,0,0.08), 0 0 1px 1px rgba(0,0,0,0.04)'
            }}
          >
            {/* Standard border only if explicitly enabled */}
            {activeConfig.showBorder && activeConfig.type === 'standard_google' && (
              <div className="absolute inset-2 sm:inset-3 rounded-xl pointer-events-none p-[3px] bg-gradient-to-tr from-[#34A853] via-[#FBBC05] via-[#EA4335] to-[#4285F4]">
                <div className="w-full h-full bg-white/95 rounded-[10px] relative">
                  <div className="absolute inset-1.5 border border-slate-200 rounded-lg" />
                </div>
              </div>
            )}

            {/* If Auto-layout mode is selected */}
            {activeConfig.elementsMode !== 'manual_placed' && activeConfig.type === 'standard_google' ? (
              <div className="relative z-10 flex flex-col justify-between h-full p-6">
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-1">
                    <span className="text-2xl font-bold text-[#4285F4]">G</span>
                    <span className="text-2xl font-bold text-[#EA4335]">o</span>
                    <span className="text-2xl font-bold text-[#FBBC05]">o</span>
                    <span className="text-2xl font-bold text-[#4285F4]">g</span>
                    <span className="text-2xl font-bold text-[#34A853]">l</span>
                    <span className="text-2xl font-bold text-[#EA4335]">e</span>
                  </div>
                  <div className="w-10 h-10 rounded-full border border-blue-500 bg-blue-50 flex items-center justify-center text-[9px] font-bold text-blue-700">
                    2026
                  </div>
                </div>

                <div className="text-center my-auto space-y-1">
                  <p className="text-[10px] tracking-widest text-blue-600 font-bold uppercase">{activeConfig.subheading}</p>
                  <h1 className="text-2xl font-serif font-bold text-gray-900">{activeConfig.heading}</h1>
                  <p className="text-xs italic text-gray-500">{activeConfig.presentationText}</p>
                  <h2 className="text-2xl font-serif font-bold text-blue-700">Alex Rivera</h2>
                  <p className="text-[11px] text-gray-700 max-w-md mx-auto">{populateCertificatePlaceholders(activeConfig.bodyText, sampleValues)}</p>
                </div>

                <div className="flex justify-between items-end text-xs">
                  <div>
                    <span className="text-[9px] text-gray-400 block uppercase">Participation Date</span>
                    <span className="font-bold text-gray-800">2026-11-10</span>
                  </div>
                  <div className="text-center">
                    <div className="w-10 h-10 bg-slate-100 border border-slate-300 rounded flex items-center justify-center text-[7px] font-bold">QR</div>
                  </div>
                  <div className="text-right">
                    <span className="text-[9px] text-gray-400 block uppercase">Authorized Signature</span>
                    {sampleSigUrl ? (
                      <img
                        src={sampleSigUrl}
                        alt="Sample Signature"
                        style={{
                          height: `${Math.round(28 * ((activeConfig.signatureScale ?? 100) / 100))}px`,
                          maxWidth: `${Math.round(120 * ((activeConfig.signatureScale ?? 100) / 100))}px`
                        }}
                        className="object-contain ml-auto"
                      />
                    ) : (
                      <span
                        className="font-serif italic block"
                        style={{ fontSize: `${Math.round(12 * ((activeConfig.signatureScale ?? 100) / 100))}px` }}
                      >
                        Priya Sharma
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Manually Placed / Google Slide Imported Elements */}
            {(activeConfig.customElements || []).map(el => {
              const isSelected = el.id === selectedElementId;
              const isSigPlaceholder = el.type === 'placeholder' && isSignaturePlaceholderTag(el.placeholderTag);
              const sigWidthPct = el.width ?? 12;
              const sigHeightPct = el.height ?? 6;
              const resolvedFont = el.customFontName
                ? `"${el.customFontName}", ${el.fontFamily === 'serif' ? 'Georgia, serif' : el.fontFamily === 'mono' ? 'monospace' : 'sans-serif'}`
                : el.fontFamily === 'serif'
                ? 'Playfair Display, Georgia, serif'
                : el.fontFamily === 'mono'
                ? 'monospace'
                : 'sans-serif';
              let content: React.ReactNode = null;

              if (isSigPlaceholder) {
                content = (
                  <div className="w-full h-full flex flex-col items-center justify-center p-1 border border-dashed border-amber-400/90 rounded bg-amber-50/40 overflow-hidden">
                    {sampleSigUrl ? (
                      <img
                        src={sampleSigUrl}
                        alt="Signature Preview"
                        className="w-full h-full object-contain pointer-events-none"
                      />
                    ) : (
                      <span
                        className="font-serif italic"
                        style={{
                          fontSize: `${el.fontSize || 15}px`,
                          color: el.color || '#202124'
                        }}
                      >
                        Priya Sharma (Sign)
                      </span>
                    )}
                  </div>
                );
              } else if (el.type === 'placeholder' && !isQrPlaceholderTag(el.placeholderTag)) {
                const val = resolvePlaceholderValue(el.placeholderTag, sampleValues) ?? `{{${el.placeholderTag}}}`;
                content = (
                  <span
                    style={{
                      fontSize: `${el.fontSize || 16}px`,
                      fontWeight: el.fontWeight || 'normal',
                      color: el.color || '#202124',
                      fontFamily: resolvedFont
                    }}
                  >
                    {val}
                  </span>
                );
              } else if (el.type === 'text') {
                content = (
                  <span
                    style={{
                      fontSize: `${el.fontSize || 16}px`,
                      fontWeight: el.fontWeight || 'normal',
                      color: el.color || '#202124',
                      fontFamily: resolvedFont
                    }}
                  >
                    {populateCertificatePlaceholders(el.customText || 'Text Box', sampleValues)}
                  </span>
                );
              } else if (el.type === 'image' && el.customText) {
                content = (
                  <img
                    src={el.customText}
                    alt={el.label || 'Slide Graphic'}
                    style={{
                      width: el.width ? `${el.width * 5}px` : '64px',
                      height: el.height ? `${el.height * 3.5}px` : 'auto',
                      objectFit: 'contain'
                    }}
                  />
                );
              } else if (el.type === 'qr' || (el.type === 'placeholder' && isQrPlaceholderTag(el.placeholderTag))) {
                const qrPx = el.width ?? 56;
                content = (
                  <div
                    className="bg-white border border-slate-300 rounded p-1 flex flex-col items-center justify-center shadow-xs"
                    style={{ width: `${qrPx}px`, height: `${qrPx}px` }}
                  >
                    <QrCode className="text-blue-600" style={{ width: `${Math.round(qrPx * 0.5)}px`, height: `${Math.round(qrPx * 0.5)}px` }} />
                    <span className="text-[6px] font-mono font-bold text-gray-500">QR VERIFY</span>
                  </div>
                );
              } else if (el.type === 'signature') {
                content = (
                  <div className="flex flex-col items-center w-full">
                    <div
                      className="w-full flex items-center justify-center border border-dashed border-amber-300/80 rounded bg-amber-50/30 overflow-hidden"
                      style={{ aspectRatio: `${(sigWidthPct * 1.414) / sigHeightPct}` }}
                    >
                      {sampleSigUrl ? (
                        <img
                          src={sampleSigUrl}
                          alt="Signature Preview"
                          className="w-full h-full object-contain pointer-events-none"
                        />
                      ) : (
                        <span className="font-serif italic text-sm text-gray-700">Priya Sharma</span>
                      )}
                    </div>
                    <div className="w-full h-[1px] bg-gray-400 mt-0.5" />
                    <span className="text-[8px] font-bold text-blue-600 mt-0.5 whitespace-nowrap">Campus Ambassador</span>
                  </div>
                );
              }

              return (
                <div
                  key={el.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedElementId(el.id);
                    canvasRef.current?.focus({ preventScroll: true });
                  }}
                  className={`absolute cursor-pointer transition-transform ${
                    isSelected ? 'ring-2 ring-blue-500 ring-offset-2 z-30' : 'hover:outline hover:outline-1 hover:outline-blue-400 z-20'
                  }`}
                  style={{
                    left: `${el.x}%`,
                    top: `${el.y}%`,
                    width: isSigPlaceholder || el.type === 'signature' ? `${sigWidthPct}%` : undefined,
                    height: isSigPlaceholder ? `${sigHeightPct}%` : undefined,
                    transform: el.textAlign === 'center' ? 'translate(-50%, -50%)' : el.textAlign === 'right' ? 'translate(-100%, -50%)' : 'translate(0%, -50%)'
                  }}
                >
                  {content}
                  {isSelected && (
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 bg-blue-600 text-white text-[8px] font-bold px-1.5 py-0.2 rounded-full whitespace-nowrap">
                      {el.label}
                    </span>
                  )}
                </div>
              );
            })}

          </div>

          <p className="text-[11px] text-gray-400 text-center">
            Tip: Click any element on the canvas and use keyboard Arrow keys to position it, <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">+</kbd> / <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">-</kbd> to resize, <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">B</kbd> to toggle bold, and <kbd className="px-1 bg-gray-100 border border-gray-200 rounded font-mono">Delete</kbd> to remove. Click &quot;Save Template&quot; to apply.
          </p>
        </div>

      </div>

      {/* Admin-only Quick Placeholders Modal */}
      {isPlaceholdersModalOpen && (
        <PlaceholdersModal
          isOpen={isPlaceholdersModalOpen}
          onClose={() => setIsPlaceholdersModalOpen(false)}
          actorUid={adminUid}
          actorEmail={adminEmail}
          onSaved={() => loadTemplates(true)}
        />
      )}

    </div>
  );
};
