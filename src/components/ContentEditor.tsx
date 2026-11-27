'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { 
  listContentAction, 
  getContentAction, 
  saveContentAction, 
  uploadFileAction, 
  deleteFileAction, 
  createDirectoryAction,
  createPostAction,
  renameFileAction,
  moveFileAction,
  compressImageAction,
  getGitStatusAction,
  getDeployStatusAction,
  triggerDeployAction,
  gitCommitAction,
  gitPushAction,
  gitPullAction,
  gitStashAction,
  gitStashPopAction,
  gitResetAction,
  getGitRemoteAction,
  gitSwitchRemoteAction,
  createFileAction,
  FileNode,
  downloadDirectoryAction,
  uploadZipAction,
  getTagsAction,
  duplicateAction,
  translateContentAction,
  restartServiceAction,
  getArticleWritingTimeAction,
  recordArticleWritingHeartbeatAction,
  gitResolveConflictAction,
  gitAbortConflictAction,
  gitCompleteConflictAction,
} from '@/lib/actions/content-editor';
import { serializeMdxAction } from '@/lib/actions/mdx';
import { MDXRemote } from 'next-mdx-remote';
import { clientMdxComponents } from '@/components/mdx-client-components';
import { Notebook } from '@/components/notebook';
import { 
  Save, Send, FileText, ChevronRight, 
  Loader2, Folder, File, Trash2, Upload, Plus, FolderPlus, Download, X, ExternalLink,
  PenSquare, Menu, GitBranch,
  GitCommit, GitPullRequest, Rocket, 
  RefreshCw, Terminal as TerminalIcon, CheckCircle2,
  RotateCw, Archive, ArchiveRestore, RotateCcw, Zap, ZapOff,
  Undo2, Redo2, ArrowRight, ArrowLeftRight, Server, AlertCircle, Share2, ArrowUpDown, Clock, AlertTriangle, Check
} from 'lucide-react';
import { toast } from '@/lib/toast';
import matter from 'gray-matter';
import { DndProvider, useDrop } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';

// Import refactored components and utils
import { ItemTypes, getFileIcon, formatSize } from './editor/utils';
import { FrontmatterData, HistoryItem, ConfirmModalProps, InputDialogProps } from './editor/types';
import ConfirmModal from './editor/ConfirmModal';
import InputDialog from './editor/InputDialog';
import TranslateModal from './editor/TranslateModal';
import FrontmatterModal from './editor/FrontmatterModal';
import DraggableFile from './editor/DraggableFile';
import ProjectsVisualEditor from './editor/ProjectsVisualEditor';
import LinksVisualEditor from './editor/LinksVisualEditor';
import Video from '@/components/mdx/Video';
import ModelViewerWrapper from '@/components/ModelViewerWrapper';
import CVClient from '@/components/CVClient';
import CodeMirror, { EditorView, Prec, keymap, basicSetup, type Facet } from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { json } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';
import { vim, Vim, getCM } from '@replit/codemirror-vim';
import { useTheme } from '@/hooks/useTheme';
import { registerNotebookVimCommands } from './notebook/vim';

const TAB_INDENT_EXTENSION = (() => {
  const setupExts = basicSetup({ tabSize: 2 });
  for (const ext of setupExts) {
    if (
      typeof ext === 'object' &&
      ext !== null &&
      'facet' in ext &&
      'value' in ext &&
      (ext as { value: unknown }).value === '  '
    ) {
      return (ext as unknown as { facet: Facet<string, string> }).facet.of('\t');
    }
  }
  return [];
})();

function EditorInternal() {
  const searchParams = useSearchParams();
  const initialPath = searchParams.get('path');
  const [tree, setTree] = useState<FileNode[]>([]);
  const [selectedNode, setSelectedNode] = useState<FileNode | null>(null);
  const [content, setContent] = useState('');
  const [mdxSource, setMdxSource] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [gitOperation, setGitOperation] = useState<'none' | 'commit' | 'push' | 'pull' | 'stash' | 'pop' | 'reset' | 'deploy' | 'switch' | 'conflict'>('none');
  const [gitStatus, setGitStatus] = useState<{ 
    status: string; 
    diff: string; 
    hash?: string;
    hasConflicts?: boolean;
    conflictedFiles?: string[];
    isMerging?: boolean;
    isRebasing?: boolean;
  }>({ status: '', diff: '', hasConflicts: false, conflictedFiles: [] });
  const [gitRemote, setGitRemote] = useState<string>('github');
  const [gitRemoteError, setGitRemoteError] = useState<string | null>(null);
  const [gitRemoteLoading, setGitRemoteLoading] = useState<boolean>(false);
  const [deployStatus, setDeployStatus] = useState<{ isActive: boolean; status: string; logs: string }>({ isActive: false, status: '', logs: '' });
  const [sidebarTab, setSidebarTab] = useState<'files' | 'git'>('files');
  const [previewMode, setPreviewMode] = useState<'split' | 'edit' | 'preview' | 'visual'>('split');
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [newPostData, setNewPostData] = useState({ title: '', slug: '', description: '' });
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [autosave, setAutosave] = useState(false);
  const [sortBy, setSortBy] = useState<
    'name-asc' | 'name-desc' | 'date-desc' | 'date-asc' | 'mtime-desc' | 'mtime-asc' | 'status-draft' | 'status-published'
  >('name-asc');
  const [previewVersion, setPreviewVersion] = useState(Date.now());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const handleSaveRef = useRef<(silent?: boolean) => Promise<void>>(() => Promise.resolve());

  // Load/Save preferences
  useEffect(() => {
    const saved = localStorage.getItem('editor-autosave');
    if (saved !== null) setAutosave(saved === 'true');
    const savedSort = localStorage.getItem('editor-sort-by');
    if (savedSort) setSortBy(savedSort as any);
  }, []);

  useEffect(() => {
    localStorage.setItem('editor-autosave', String(autosave));
  }, [autosave]);

  useEffect(() => {
    localStorage.setItem('editor-sort-by', sortBy);
  }, [sortBy]);

  // Confirmation & Input Modal State
  const [confirmConfig, setConfirmModal] = useState<ConfirmModalProps | null>(null);
  const [inputConfig, setInputConfig] = useState<InputDialogProps | null>(null);
  const [frontmatterConfig, setFrontmatterModal] = useState<{ isOpen: boolean; data: FrontmatterData; path: string } | null>(null);
  const [translateConfig, setTranslateConfig] = useState<{ isOpen: boolean; path: string } | null>(null);

  // History for Undo/Redo
  const [undoStack, setUndoStack] = useState<HistoryItem[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryItem[]>([]);

  const currentTheme = useTheme();
  const editorViewRef = useRef<EditorView | null>(null);
  const [vimMode, setVimMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem('editor_vim_mode');
    return saved !== null ? saved === 'true' : true;
  });

  const toggleVimMode = useCallback(() => {
    setVimMode(prev => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('editor_vim_mode', String(next));
      }
      return next;
    });
  }, []);

  const ensureInsertMode = useCallback((view?: EditorView | null) => {
    if (!view) return;
    const setMode = () => {
      const cm = getCM(view);
      if (cm && cm.state.vim && !cm.state.vim.insertMode) {
        Vim.handleKey(cm, 'i', 'user');
      }
    };
    setMode();
    requestAnimationFrame(setMode);
  }, []);

  useEffect(() => {
    if (vimMode && editorViewRef.current) {
      ensureInsertMode(editorViewRef.current);
    }
  }, [vimMode, ensureInsertMode]);

  const customEditorTheme = useMemo(() => {
    return EditorView.theme({
      '&': {
        height: '100%',
        fontSize: '13px',
        backgroundColor: 'transparent !important',
      },
      '&.cm-focused': {
        outline: 'none !important',
        boxShadow: 'none !important',
      },
      '.cm-scroller': {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        lineHeight: '1.6',
      },
      '.cm-gutters': {
        backgroundColor: 'transparent !important',
        border: 'none !important',
        color: '#9ca3af',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        minWidth: '28px',
        paddingRight: '8px',
        fontSize: '11px',
        lineHeight: '1.6',
      },
      '.cm-activeLine': {
        backgroundColor: 'rgba(59, 130, 246, 0.05) !important',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent !important',
        color: '#3b82f6 !important',
        fontWeight: '600',
      },
      '.cm-panels, .cm-panels-bottom, .cm-panels-top': {
        zIndex: '1 !important',
      },
      '.cm-vim-panel': {
        padding: '2px 8px',
        fontSize: '11px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        backgroundColor: 'rgba(128, 128, 128, 0.08)',
        borderTop: '1px solid rgba(128, 128, 128, 0.2)',
        zIndex: '1 !important',
      },
      '.cm-vim-panel input': {
        fontFamily: 'inherit',
        fontSize: '11px',
        outline: 'none',
        border: 'none',
      },
    });
  }, []);

  const isMdx = !!(selectedNode?.name.endsWith('.mdx') || selectedNode?.name.endsWith('.md'));
  const isJson = !!selectedNode?.name.endsWith('.json');
  const isTxt = !!selectedNode?.name.endsWith('.txt');
  const isHtml = !!selectedNode?.name.endsWith('.html');
  const isCss = !!selectedNode?.name.endsWith('.css');
  const isJs = !!(selectedNode?.name.endsWith('.js') || selectedNode?.name.endsWith('.ts') || selectedNode?.name.endsWith('.tsx') || selectedNode?.name.endsWith('.jsx'));
  const isImage = !!selectedNode && ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(selectedNode.name.split('.').pop()?.toLowerCase() || '');
  const isNotebookJson = useMemo(() => {
    if (!isJson) return false;
    try {
      const parsed = JSON.parse(content || '{}');
      return Array.isArray(parsed?.cells);
    } catch {
      return false;
    }
  }, [isJson, content]);

  const hasVisualEditor = selectedNode?.name === 'projects.json' || selectedNode?.name === 'links.json' || isNotebookJson;

  const codeMirrorExtensions = useMemo(() => {
    const editorKeymap = Prec.highest(
      keymap.of([
        {
          key: 'Mod-s',
          run: () => {
            handleSaveRef.current();
            return true;
          },
        },
        {
          key: 'Tab',
          run: (view) => {
            const cm = getCM(view);
            if (cm?.state?.vim && !cm.state.vim.insertMode) {
              return false;
            }
            const { state } = view;
            const { from, to } = state.selection.main;
            const startLine = state.doc.lineAt(from);
            const endLine = state.doc.lineAt(to);

            if (startLine.number !== endLine.number) {
              const changes: { from: number; insert: string }[] = [];
              for (let lineNo = startLine.number; lineNo <= endLine.number; lineNo++) {
                const line = state.doc.line(lineNo);
                if (lineNo === endLine.number && to === line.from) continue;
                changes.push({ from: line.from, insert: '\t' });
              }
              view.dispatch({ changes });
              return true;
            }

            view.dispatch(state.replaceSelection('\t'));
            return true;
          },
        },
        {
          key: 'Shift-Tab',
          run: (view) => {
            const { state } = view;
            const { from, to } = state.selection.main;
            const startLine = state.doc.lineAt(from);
            const endLine = state.doc.lineAt(to);
            const changes: { from: number; to: number }[] = [];

            for (let lineNo = startLine.number; lineNo <= endLine.number; lineNo++) {
              const line = state.doc.line(lineNo);
              if (lineNo > startLine.number && lineNo === endLine.number && to === line.from) continue;
              if (line.text.startsWith('\t')) {
                changes.push({ from: line.from, to: line.from + 1 });
              } else {
                const match = line.text.match(/^ {1,4}/);
                if (match) {
                  changes.push({ from: line.from, to: line.from + match[0].length });
                }
              }
            }

            if (changes.length > 0) {
              view.dispatch({ changes });
            }
            return true;
          },
        },
      ])
    );

    const exts = [
      TAB_INDENT_EXTENSION,
      editorKeymap,
      EditorView.lineWrapping,
      customEditorTheme,
    ];

    if (isMdx) {
      exts.push(markdown());
    } else if (isJson) {
      exts.push(json());
    } else if (isJs) {
      exts.push(javascript({ typescript: true, jsx: true }));
    }

    if (vimMode) {
      exts.push(vim({ status: true }));
    }

    return exts;
  }, [isMdx, isJson, isJs, vimMode, customEditorTheme]);

  const articleStats = useMemo(() => {
    let total = 0;
    let published = 0;
    let totalTranslations = 0;
    let publishedTranslations = 0;

    const countArticles = (nodes: FileNode[]) => {
      nodes.forEach(node => {
        if (node.type === 'directory' && node.name !== 'apps' && node.name !== 'public') {
          const mdxFiles = node.children?.filter(child => child.type === 'file' && child.name.endsWith('.mdx')) || [];
          if (mdxFiles.length > 0) {
            total++;
            const hasPublished = mdxFiles.some(child => !child.isDraft);
            if (hasPublished) {
              published++;
            }
            mdxFiles.forEach(file => {
              totalTranslations++;
              if (!file.isDraft) {
                publishedTranslations++;
              }
            });
          } else if (node.children && node.children.length > 0) {
            countArticles(node.children);
          }
        }
      });
    };

    countArticles(tree);

    return { total, published, totalTranslations, publishedTranslations };
  }, [tree]);

  const articleSlug = useMemo(() => {
    if (!selectedNode || !selectedNode.name.endsWith('.mdx')) return null;
    return selectedNode.path.includes('/')
      ? selectedNode.path.replace(/\/[^/]+\.mdx$/, '')
      : selectedNode.path.replace(/\.mdx$/, '');
  }, [selectedNode]);

  const [writingSeconds, setWritingSeconds] = useState<number>(0);
  const lastActivityRef = useRef<number>(Date.now());

  // Load writing time for article from PostgreSQL
  useEffect(() => {
    if (!articleSlug) {
      setWritingSeconds(0);
      return;
    }
    let isMounted = true;
    getArticleWritingTimeAction(articleSlug).then(sec => {
      if (isMounted) setWritingSeconds(sec);
    }).catch(() => {});
    return () => { isMounted = false; };
  }, [articleSlug]);

  // Periodic heartbeat tracker for active writing time
  useEffect(() => {
    if (!articleSlug) return;
    const interval = setInterval(() => {
      const now = Date.now();
      if (now - lastActivityRef.current < 30000) {
        setWritingSeconds(prev => prev + 10);
        recordArticleWritingHeartbeatAction(articleSlug, 10).catch(() => {});
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [articleSlug]);

  const formatWritingTime = useCallback((totalSeconds: number): string => {
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    }
    return `${minutes}m`;
  }, []);

  const sortNodes = useCallback((nodes: FileNode[], sort: typeof sortBy): FileNode[] => {
    return [...nodes]
      .sort((a, b) => {
        if ((a.name === 'public' || a.name === 'apps') && a.path.split('/').length === 1) return -1;
        if ((b.name === 'public' || b.name === 'apps') && b.path.split('/').length === 1) return 1;

        if (a.type !== b.type) {
          return a.type === 'directory' ? -1 : 1;
        }

        switch (sort) {
          case 'name-asc':
            return a.name.localeCompare(b.name);
          case 'name-desc':
            return b.name.localeCompare(a.name);
          case 'date-desc': {
            const timeA = a.date ? new Date(a.date).getTime() : 0;
            const timeB = b.date ? new Date(b.date).getTime() : 0;
            if (timeB !== timeA) return timeB - timeA;
            return a.name.localeCompare(b.name);
          }
          case 'date-asc': {
            const timeA = a.date ? new Date(a.date).getTime() : 0;
            const timeB = b.date ? new Date(b.date).getTime() : 0;
            if (timeA !== timeB) return timeA - timeB;
            return a.name.localeCompare(b.name);
          }
          case 'mtime-desc': {
            const timeA = a.mtime || 0;
            const timeB = b.mtime || 0;
            if (timeB !== timeA) return timeB - timeA;
            return a.name.localeCompare(b.name);
          }
          case 'mtime-asc': {
            const timeA = a.mtime || 0;
            const timeB = b.mtime || 0;
            if (timeA !== timeB) return timeA - timeB;
            return a.name.localeCompare(b.name);
          }
          case 'status-draft': {
            const draftA = a.isDraft ? 1 : 0;
            const draftB = b.isDraft ? 1 : 0;
            if (draftB !== draftA) return draftB - draftA;
            return a.name.localeCompare(b.name);
          }
          case 'status-published': {
            const draftA = a.isDraft ? 1 : 0;
            const draftB = b.isDraft ? 1 : 0;
            if (draftA !== draftB) return draftA - draftB;
            return a.name.localeCompare(b.name);
          }
          default:
            return a.name.localeCompare(b.name);
        }
      })
      .map(node => {
        if (node.children && node.children.length > 0) {
          return {
            ...node,
            children: sortNodes(node.children, sort)
          };
        }
        return node;
      });
  }, []);

  const sortedTree = useMemo(() => {
    return sortNodes(tree, sortBy);
  }, [tree, sortBy, sortNodes]);

  // Partition top-level nodes into:
  // 1. Public assets/apps
  // 2. Categories (directories without .mdx in their first level)
  // 3. Articles without categories (directories with .mdx in their first level)
  // 4. Root content files (links.json, projects.json, etc.)
  const { publicSection, categoriesSection, articlesSection, rootFilesSection } = useMemo(() => {
    const publicSection: FileNode[] = [];
    const categoriesSection: FileNode[] = [];
    const articlesSection: FileNode[] = [];
    const rootFilesSection: FileNode[] = [];

    sortedTree.forEach(node => {
      if (node.type === 'file') {
        rootFilesSection.push(node);
      } else if (node.name === 'public' || node.name === 'apps') {
        publicSection.push(node);
      } else {
        const hasMdxAtFirstLevel = Boolean(node.children?.some(child => child.name.endsWith('.mdx')));
        if (hasMdxAtFirstLevel) {
          articlesSection.push(node);
        } else {
          categoriesSection.push(node);
        }
      }
    });

    return { publicSection, categoriesSection, articlesSection, rootFilesSection };
  }, [sortedTree]);

  const loadTree = useCallback(async () => {
    try {
      const data = await listContentAction();
      setTree(data);
    } catch {
      toast.error("Failed to load file tree");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTags = useCallback(async () => {
    try {
      const tags = await getTagsAction();
      setAvailableTags(tags);
    } catch {}
  }, []);

  const loadGitRemote = useCallback(async () => {
    setGitRemoteLoading(true);
    try {
      const result = await getGitRemoteAction();
      if (result.success && result.remote) {
        setGitRemote(result.remote);
        setGitRemoteError(null);
      } else {
        setGitRemoteError(result.error || "Impossibile recuperare il remote corrente.");
      }
    } catch (err: any) {
      setGitRemoteError(err.message || "Errore durante il recupero del remote.");
    } finally {
      setGitRemoteLoading(false);
    }
  }, []);

  const loadGitStatus = useCallback(async () => {
    try {
      const result = await getGitStatusAction();
      if (result.success) setGitStatus({ 
        status: result.status || 'Clean', 
        diff: result.diff || '',
        hash: result.hash,
        hasConflicts: result.hasConflicts,
        conflictedFiles: result.conflictedFiles || [],
        isMerging: result.isMerging,
        isRebasing: result.isRebasing,
      });
    } catch (error) {}
    loadGitRemote();
  }, [loadGitRemote]);

  const loadDeployStatus = useCallback(async () => {
    try {
      const result = await getDeployStatusAction();
      if (result.success) {
        setDeployStatus({ 
          isActive: result.isActive ?? false, 
          status: result.status ?? '', 
          logs: result.logs ?? '' 
        });
      }
    } catch (error) {}
  }, []);

  // Initial load
  useEffect(() => {
    loadTree();
    loadGitStatus();
    loadGitRemote();
    loadTags();
  }, [loadTree, loadGitStatus, loadGitRemote, loadTags]);

  // Update preview version when tree changes to bust cache
  useEffect(() => {
    if (tree.length > 0) {
      setPreviewVersion(Date.now());
    }
  }, [tree]);

  // Handle initial path selection
  useEffect(() => {
    if (initialPath && tree.length > 0) {
      const parts = initialPath.split('/');
      const newExpanded = new Set<string>();
      let current = '';
      for (const part of parts) {
        current = current ? `${current}/${part}` : part;
        newExpanded.add(current);
      }
      setExpandedPaths(prev => new Set([...prev, ...newExpanded]));

      const findNode = (nodes: FileNode[], target: string): FileNode | null => {
        for (const node of nodes) {
          if (node.path === target) return node;
          if (node.children) {
            const found = findNode(node.children, target);
            if (found) return found;
          }
        }
        return null;
      };

      const targetNode = findNode(tree, initialPath);
      if (targetNode) {
        setSelectedNode(targetNode);
      }
    }
  }, [initialPath, tree]);

  // Selective polling: deployment status and git remote when tab is active
  useEffect(() => {
    if (sidebarTab === 'git') {
      loadGitRemote();
      loadDeployStatus();
      const interval = setInterval(loadDeployStatus, 5000);
      return () => clearInterval(interval);
    }
  }, [sidebarTab, loadDeployStatus, loadGitRemote]);

  useEffect(() => {
    async function loadFileContent() {
      if (!selectedNode || selectedNode.type === 'directory') return;
      
      const isTextFile = !!(
        selectedNode.name.endsWith('.mdx') || 
        selectedNode.name.endsWith('.json') || 
        selectedNode.name.endsWith('.txt') ||
        selectedNode.name.endsWith('.html') ||
        selectedNode.name.endsWith('.css') ||
        selectedNode.name.endsWith('.js')
      );
      if (!isTextFile) {
        setContent('');
        setIsDirty(false);
        return;
      }
      
      setLoading(true);
      try {
        const fileContent = await getContentAction(selectedNode.path);
        setContent(fileContent);
        setIsDirty(false);
        
        let isNb = false;
        if (selectedNode.name.endsWith('.json')) {
          try {
            const parsed = JSON.parse(fileContent);
            if (Array.isArray(parsed?.cells)) {
              isNb = true;
            }
          } catch {}
        }

        if (selectedNode.name === 'projects.json' || selectedNode.name === 'links.json') {
          setPreviewMode('visual');
        } else if (isNb) {
          setPreviewMode(window.innerWidth < 1024 ? 'visual' : 'split');
        } else if (selectedNode.name.endsWith('.mdx')) {
          setPreviewMode(window.innerWidth < 1024 ? 'edit' : 'split');
        } else {
          setPreviewMode('edit');
        }

        if (window.innerWidth < 1024) setIsSidebarOpen(false);
      } catch {
        toast.error("Failed to load file tree");
      } finally {
        setLoading(false);
      }
    }
    loadFileContent();
  }, [selectedNode]);

  const updatePreview = useCallback(async (text: string) => {
    if (!text || !selectedNode?.name.endsWith('.mdx')) return;
    try {
      const { content: mdxContent } = matter(text);
      const result = await serializeMdxAction(mdxContent);
      if (result.success) setMdxSource(result.source);
    } catch (error) {
      console.error("MDX error", error);
    }
  }, [selectedNode]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (content) updatePreview(content);
    }, 500);
    return () => clearTimeout(timer);
  }, [content, updatePreview]);

  const getFileInfo = useCallback(() => {
    if (!selectedNode) return { type: 'blog', slug: '' };
    const parts = selectedNode.path.split('/');
    if (parts.length === 1) return { type: 'blog', slug: '' };
    const isFile = selectedNode.type === 'file' || selectedNode.path.endsWith('.mdx');
    if (parts[0] === 'public' || parts[0] === 'apps') {
      const slugParts = isFile ? parts.slice(1, -1) : parts.slice(1);
      return { type: parts[0], slug: slugParts.join('/') };
    }
    const slugParts = isFile ? parts.slice(0, -1) : parts;
    return { type: 'blog', slug: slugParts.join('/') };
  }, [selectedNode]);

  const handlePreview = useCallback(() => {
    if (!selectedNode || !selectedNode.path.endsWith('.mdx')) return;
    
    const parts = selectedNode.path.split('/');
    const { type, slug } = getFileInfo();
    const fileName = parts[parts.length - 1];
    const lang = fileName.replace('.mdx', '');
    
    let url = '';
    if (type === 'public' && slug === 'cv') {
      url = lang === 'en' ? '/cv' : `/${lang}/cv`;
    } else {
      url = lang === 'en' ? `/blog/${slug}` : `/${lang}/blog/${slug}`;
    }
    window.open(url, '_blank');
  }, [selectedNode, getFileInfo]);

  const toggleExpand = (path: string) => {
    setExpandedPaths(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleSave = useCallback(async (silent = false) => {
    if (!selectedNode || selectedNode.type === 'directory') return;
    setSaving(true);
    try {
      await saveContentAction(selectedNode.path, content);
      setIsDirty(false);
      if (!silent) toast.success("Saved locally");
      loadGitStatus(); // Fetch git status only on save
    } catch {
      if (!silent) toast.error("Failed to save");
    } finally {
      setSaving(false);
    }
  }, [selectedNode, content, loadGitStatus]);

  useEffect(() => {
    handleSaveRef.current = handleSave;
  }, [handleSave]);

  // Autosave effect
  useEffect(() => {
    if (autosave && isDirty && !saving && (isMdx || isJson || isTxt || isHtml || isCss || isJs)) {
      const timer = setTimeout(() => {
        handleSave(true);
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [content, autosave, isDirty, saving, handleSave, isMdx, isJson, isTxt, isHtml, isCss, isJs]);

  const convertSpacesToTabs = useCallback(() => {
    const newContent = content.replace(/ {4}/g, '\t');
    if (newContent !== content) {
      setContent(newContent);
      setIsDirty(true);
      toast.success("Converted 4-spaces to tabs");
    }
  }, [content]);

  useEffect(() => {
    registerNotebookVimCommands();
    const handleEditorSaveEvent = () => {
      handleSave();
    };
    window.addEventListener('editor-save', handleEditorSaveEvent);
    return () => window.removeEventListener('editor-save', handleEditorSaveEvent);
  }, [handleSave]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
      if ((e.altKey && e.shiftKey && e.key === 'F') || (e.altKey && e.shiftKey && e.key === 'f')) {
        e.preventDefault();
        convertSpacesToTabs();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave, convertSpacesToTabs]);


  const handleGitCommit = async () => {
    setInputConfig({
      isOpen: true,
      title: "Commit Changes",
      defaultValue: "Update from web editor",
      placeholder: "Commit message...",
      confirmLabel: "Commit",
      onConfirm: async (message) => {
        setInputConfig(null);
        if (!message) return;
        setGitOperation('commit');
        try {
          const result = await gitCommitAction(message);
          if (result.success) {
            toast.success("Committed locally");
            loadGitStatus();
          } else {
            toast.error(`Error: ${result.error}`);
          }
        } catch (error) {
          toast.error("Commit failed");
        } finally {
          setGitOperation('none');
        }
      },
      onCancel: () => setInputConfig(null)
    });
  };

  const handleGitPush = async () => {
    setGitOperation('push');
    try {
      const result = await gitPushAction();
      if (result.success) {
        toast.success("Pushed to remote");
        loadGitStatus();
      } else {
        toast.error(`Push failed. You might need to pull first.`);
      }
    } catch {
      toast.error("Push failed");
    } finally {
      setGitOperation('none');
    }
  };

  const handleGitPull = async () => {
    setGitOperation('pull');
    try {
      const result = await gitPullAction();
      if (result.success) {
        toast.success("Pulled and rebased");
        loadGitStatus();
        loadTree();
      } else {
        toast.error(result.error || "Pull failed");
      }
    } catch {
      toast.error("Pull failed");
    } finally {
      setGitOperation('none');
    }
  };

  const handleGitStash = async () => {
    setGitOperation('stash');
    try {
      const result = await gitStashAction();
      if (result.success) {
        toast.success("Changes stashed");
        loadGitStatus();
      }
    } finally {
      setGitOperation('none');
    }
  };

  const handleGitPop = async () => {
    setGitOperation('pop');
    try {
      const result = await gitStashPopAction();
      if (result.success) {
        toast.success("Stash popped");
        loadGitStatus();
      } else {
        toast.error(result.error || "Failed to pop stash");
      }
    } finally {
      setGitOperation('none');
    }
  };

  const handleGitReset = async () => {
    setConfirmModal({
      isOpen: true,
      title: "Hard Reset",
      message: "This will DISCARD all local changes and reset to the last commit. Are you sure?",
      confirmLabel: "Reset Everything",
      confirmVariant: "danger",
      onConfirm: async () => {
        setConfirmModal(null);
        setGitOperation('reset');
        try {
          const result = await gitResetAction();
          if (result.success) {
            toast.success("Reset complete");
            loadGitStatus();
            loadTree();
          }
        } finally {
          setGitOperation('none');
        }
      },
      onCancel: () => setConfirmModal(null)
    });
  };

  const handleResolveConflict = async (file: string, resolution: 'ours' | 'theirs' | 'mark-resolved') => {
    setGitOperation('conflict');
    try {
      const res = await gitResolveConflictAction(file, resolution);
      if (res.success) {
        toast.success(`Resolved ${file} (${resolution})`);
        await loadGitStatus();
        await loadTree();
        if (selectedNode?.path === file) {
          const fresh = await getContentAction(file);
          setContent(fresh);
          setIsDirty(false);
        }
      } else {
        toast.error(`Resolution failed: ${res.error}`);
      }
    } catch (err: any) {
      toast.error(`Resolution error: ${err.message}`);
    } finally {
      setGitOperation('none');
    }
  };

  const handleAbortConflict = async () => {
    setConfirmModal({
      isOpen: true,
      title: "Abort Merge/Rebase",
      message: "Are you sure you want to abort the current merge and discard unmerged changes?",
      confirmLabel: "Abort Merge",
      confirmVariant: "danger",
      onConfirm: async () => {
        setConfirmModal(null);
        setGitOperation('conflict');
        try {
          const res = await gitAbortConflictAction();
          if (res.success) {
            toast.success("Merge aborted");
            await loadGitStatus();
            await loadTree();
          } else {
            toast.error(`Abort failed: ${res.error}`);
          }
        } catch (err: any) {
          toast.error(`Abort error: ${err.message}`);
        } finally {
          setGitOperation('none');
        }
      },
      onCancel: () => setConfirmModal(null)
    });
  };

  const handleCompleteConflict = async () => {
    setGitOperation('conflict');
    try {
      const res = await gitCompleteConflictAction();
      if (res.success) {
        toast.success("Merge completed successfully!");
        await loadGitStatus();
        await loadTree();
      } else {
        toast.error(res.error || "Failed to complete merge");
      }
    } catch (err: any) {
      toast.error(`Error completing merge: ${err.message}`);
    } finally {
      setGitOperation('none');
    }
  };

  const handleOpenConflictedFile = (filePath: string) => {
    const parts = filePath.split('/');
    let current = '';
    const newExpanded = new Set(expandedPaths);
    for (let i = 0; i < parts.length - 1; i++) {
      current = current ? `${current}/${parts[i]}` : parts[i];
      newExpanded.add(current);
    }
    setExpandedPaths(newExpanded);

    const findNode = (nodes: FileNode[], target: string): FileNode | null => {
      for (const node of nodes) {
        if (node.path === target) return node;
        if (node.children) {
          const found = findNode(node.children, target);
          if (found) return found;
        }
      }
      return null;
    };
    const node = findNode(tree, filePath);
    if (node) {
      setSelectedNode(node);
    } else {
      setSelectedNode({
        name: parts[parts.length - 1],
        path: filePath,
        type: 'file',
      });
    }
  };

  const handleDeploy = async () => {
    setConfirmModal({
      isOpen: true,
      title: "Trigger Deployment",
      message: "This will start a full website build and restart the service. Are you sure?",
      confirmLabel: "Deploy Now",
      confirmVariant: "purple",
      onConfirm: async () => {
        setConfirmModal(null);
        setGitOperation('deploy');
        try {
          const result = await triggerDeployAction();
          if (result.success) {
            toast.success("Deployment started");
            loadDeployStatus();
          } else {
            toast.error(`Error: ${result.error}`);
          }
        } catch (error) {
          toast.error("Deployment trigger failed");
        } finally {
          setGitOperation('none');
        }
      },
      onCancel: () => setConfirmModal(null)
    });
  };

  const handleRestartService = async () => {
    setConfirmModal({
      isOpen: true,
      title: "Restart Website Service",
      message: "This will immediately restart the web server process. Any active sessions might be briefly interrupted. Continue?",
      confirmLabel: "Restart Now",
      confirmVariant: "danger",
      onConfirm: async () => {
        setConfirmModal(null);
        setGitOperation('deploy'); // Reusing deploy state for loading UI
        try {
          const result = await restartServiceAction();
          if (result.success) {
            toast.success("Service restart triggered successfully");
          } else {
            toast.error("Failed to restart service: " + result.error);
          }
        } catch (error: any) {
          toast.error("Restart failed: " + error.message);
        } finally {
          setGitOperation('none');
          loadDeployStatus();
        }
      },
      onCancel: () => setConfirmModal(null)
    });
  };

  const handleGitSwitch = async () => {
    setGitOperation('switch');
    setGitRemoteError(null);
    try {
      const result = await gitSwitchRemoteAction();
      if (result.success && result.remote) {
        setGitRemote(result.remote);
        toast.success(`Remote scambiato con successo a ${result.remote.toUpperCase()}`);
        loadGitStatus();
      } else {
        const errMsg = result.error || "Errore durante lo switch del remote.";
        setGitRemoteError(errMsg);
        toast.error(errMsg);
      }
    } catch (err: any) {
      const errMsg = err.message || "Errore durante lo switch del remote.";
      setGitRemoteError(errMsg);
      toast.error(errMsg);
    } finally {
      setGitOperation('none');
    }
  };

  async function handleDelete(path: string, name: string) {
    setConfirmModal({
      isOpen: true,
      title: "Delete File",
      message: `Are you sure you want to delete "${name}"? This action is irreversible.`,
      confirmLabel: "Delete Forever",
      confirmVariant: "danger",
      onConfirm: async () => {
        setConfirmModal(null);
        try {
          await deleteFileAction(path);
          if (selectedNode?.path === path) setSelectedNode(null);
          loadTree();
          loadGitStatus();
          toast.success("Deleted");
        } catch (error) {
          toast.error("Failed to delete");
        }
      },
      onCancel: () => setConfirmModal(null)
    });
  }

  // --- File System Actions with Undo/Redo support ---

  const performAction = async (type: HistoryItem['type'], params: any, skipHistory = false) => {
    let result: any;
    let inverseParams: any;

    try {
      switch (type) {
        case 'move':
          result = await moveFileAction(params.oldPath, params.newParentPath);
          inverseParams = { oldPath: `${params.newParentPath}/${params.oldPath.split('/').pop()}`.replace(/^\//, ''), newParentPath: params.oldPath.split('/').slice(0, -1).join('/') };
          break;
        case 'rename':
          result = await renameFileAction(params.oldPath, params.newName);
          inverseParams = { oldPath: `${params.oldPath.split('/').slice(0, -1).join('/')}/${params.newName}`.replace(/^\//, ''), newName: params.oldPath.split('/').pop() };
          break;
        case 'create_folder':
          result = await createDirectoryAction(params.path);
          break;
        case 'create_post':
          result = await createPostAction(params.slug, params.title, params.description);
          break;
      }

      if (result.success) {
        if (!skipHistory) {
          setUndoStack(prev => [{ type, params, inverseParams }, ...prev]);
          setRedoStack([]);
        }
        loadTree();
        loadGitStatus();
        return result;
      }
    } catch (e) {
      toast.error("Action failed");
    }
    return { success: false };
  };

  const handleUndo = async () => {
    if (undoStack.length === 0) return;
    const item = undoStack[0];
    
    if (item.type === 'move' || item.type === 'rename') {
      const result = await performAction(item.type, item.inverseParams, true);
      if (result.success) {
        setUndoStack(prev => prev.slice(1));
        setRedoStack(prev => [item, ...prev]);
        toast.success(`Undone: ${item.type}`);
      }
    } else {
      toast.info("Undo not supported for this action");
      setUndoStack(prev => prev.slice(1));
    }
  };

  const handleRedo = async () => {
    if (redoStack.length === 0) return;
    const item = redoStack[0];
    const result = await performAction(item.type, item.params, true);
    if (result.success) {
      setRedoStack(prev => prev.slice(1));
      setUndoStack(prev => [item, ...prev]);
      toast.success(`Redone: ${item.type}`);
    }
  };

  async function handleRename(oldPath: string) {
    const oldName = oldPath.split('/').pop() || "";
    setInputConfig({
      isOpen: true,
      title: "Rename File/Folder",
      defaultValue: oldName,
      confirmLabel: "Rename",
      onConfirm: async (newName) => {
        setInputConfig(null);
        if (!newName || newName === oldName) return;
        await performAction('rename', { oldPath, newName });
      },
      onCancel: () => setInputConfig(null)
    });
  }

  async function handleMove(oldPath: string, newParentPath: string) {
    if (oldPath === newParentPath || oldPath.startsWith(newParentPath + '/')) return;
    await performAction('move', { oldPath, newParentPath });
  }

  async function handleCompress(path: string) {
    setLoading(true);
    try {
      const result = await compressImageAction(path);
      if (result.success) {
        toast.success(`Compressed: ${result.newPath}`);
        loadTree();
        loadGitStatus();
      }
    } catch {
      toast.error("Compression failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleDuplicate(path: string) {
    setLoading(true);
    try {
      const result = await duplicateAction(path);
      if (result.success) {
        toast.success("Duplicated successfully");
        loadTree();
        loadGitStatus();
      }
    } catch {
      toast.error("Duplication failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleTranslate(path: string, targetLocales: string[]) {
    setTranslateConfig(null);
    setLoading(true);
    try {
      for (const locale of targetLocales) {
        const result = await translateContentAction(path, locale);
        if (result.success) {
          toast.success(`Translated to ${locale.toUpperCase()} successfully`);
        } else {
          toast.error(`Failed to translate to ${locale.toUpperCase()}: ${result.error}`);
        }
      }
      loadTree();
      loadGitStatus();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`Translation error: ${message}`);
    } finally {
      setLoading(false);
    }
  }

  async function handleEditFrontmatter(path: string) {
    setLoading(true);
    try {
      // Use current content if it's the same file, otherwise fetch from disk
      const fileContent = (selectedNode && selectedNode.path === path) 
        ? content 
        : await getContentAction(path);
      const { data } = matter(fileContent);
      setFrontmatterModal({
        isOpen: true,
        path: path,
        data: {
          ...data,
          title: (data.title as string) || '',
          description: (data.description as string) || '',
          date: data.date ? (data.date instanceof Date ? data.date.toISOString() : String(data.date)) : new Date().toISOString(),
          updated: data.updated ? (data.updated instanceof Date ? data.updated.toISOString() : String(data.updated)) : undefined,
          draft: !!data.draft,
          preview: !!data.preview,
          preview_passcode: data.preview_passcode ? String(data.preview_passcode) : undefined,
          selected: !!data.selected,
          tags: (Array.isArray(data.tags) ? data.tags : []).map(t => String(t).toLowerCase().trim()).filter(Boolean),
          reviewed: data.reviewed !== undefined ? Boolean(data.reviewed) : (path.endsWith('en.mdx') ? true : false),
        }
      });
    } catch {
      toast.error("Failed to load metadata");
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveFrontmatter(newData: FrontmatterData) {
    if (!frontmatterConfig) return;
    const targetPath = frontmatterConfig.path;
    setSaving(true);
    try {
      // Use current content if we are editing the currently open file
      // otherwise we need to fetch the content again to apply frontmatter
      let bodyContent: string;
      if (selectedNode && selectedNode.path === targetPath) {
        bodyContent = matter(content).content;
      } else {
        const fileContent = await getContentAction(targetPath);
        bodyContent = matter(fileContent).content;
      }
      
      // Clean up newData to ensure only serializable fields are included
      // YAML stringifier (js-yaml used by gray-matter) throws on undefined values
      const sanitizedData = Object.fromEntries(
        Object.entries(newData)
          .filter(([_, v]) => v !== undefined)
          .map(([k, v]) => {
            if (k === 'tags' && Array.isArray(v)) {
              return [k, v.map(t => String(t).toLowerCase().trim()).filter(Boolean)];
            }
            return [k, v];
          })
      );
      
      const newFileContent = matter.stringify(bodyContent, sanitizedData);
      
      const result = await saveContentAction(targetPath, newFileContent);
      if (result.success) {
        if (selectedNode && selectedNode.path === targetPath) {
          setContent(newFileContent);
          setIsDirty(false);
        }
        setFrontmatterModal(null);
        toast.success("Metadata updated");
        loadGitStatus();
        // Force preview update if it's an MDX file and it's the currently open one
        if (targetPath.endsWith('.mdx') && selectedNode && selectedNode.path === targetPath) {
          updatePreview(newFileContent);
        }
      } else {
        throw new Error("Save failed");
      }
    } catch (e: any) {
      console.error("Error saving frontmatter:", e);
      toast.error(e.message || "Failed to save metadata");
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadDir(path: string) {
    setLoading(true);
    try {
      const result = await downloadDirectoryAction(path);
      if (result.success && result.data) {
        const link = document.createElement('a');
        link.href = `data:application/zip;base64,${result.data}`;
        link.download = result.fileName || 'download.zip';
        link.click();
        toast.success("Download started");
      } else {
        toast.error(result.error || "Download failed");
      }
    } catch {
      toast.error("Download failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleUploadZip(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    let targetDir = "";
    if (selectedNode) {
      targetDir = selectedNode.type === 'directory' ? selectedNode.path : selectedNode.path.split('/').slice(0, -1).join('/');
    }

    setLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('dir', targetDir);
      const result = await uploadZipAction(formData);
      if (result.success) {
        toast.success("ZIP uploaded and extracted");
        loadTree();
        loadGitStatus();
      } else {
        toast.error(result.error || "Upload failed");
      }
    } catch {
      toast.error("Upload failed");
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  }

  async function handleCreateFolder() {
    setInputConfig({
      isOpen: true,
      title: "New Folder",
      placeholder: "Folder name...",
      confirmLabel: "Create",
      onConfirm: async (name) => {
        setInputConfig(null);
        if (!name) return;
        
        let basePath = "";
        if (selectedNode) {
          basePath = selectedNode.type === 'directory' ? selectedNode.path : selectedNode.path.split('/').slice(0, -1).join('/');
        }
        
        const fullPath = basePath ? `${basePath}/${name}` : name;
        await performAction('create_folder', { path: fullPath });
      },
      onCancel: () => setInputConfig(null)
    });
  }

  async function handleCreateFile() {
    setInputConfig({
      isOpen: true,
      title: "New File",
      placeholder: "Filename (e.g. data.json, post.mdx)...",
      confirmLabel: "Create",
      onConfirm: async (name) => {
        setInputConfig(null);
        if (!name) return;
        
        let basePath = "";
        if (selectedNode) {
          basePath = selectedNode.type === 'directory' ? selectedNode.path : selectedNode.path.split('/').slice(0, -1).join('/');
        }
        
        const fullPath = basePath ? `${basePath}/${name}` : name;
        setLoading(true);
        try {
          const result = await createFileAction(fullPath, '');
          if (result.success) {
            toast.success("File created");
            loadTree();
            loadGitStatus();
          }
        } catch (error: any) {
          toast.error(error.message || "Failed to create file");
        } finally {
          setLoading(false);
        }
      },
      onCancel: () => setInputConfig(null)
    });
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    let targetDir = "";
    if (selectedNode) {
      targetDir = selectedNode.type === 'directory' ? selectedNode.path : selectedNode.path.split('/').slice(0, -1).join('/');
    }

    setLoading(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const formData = new FormData();
        formData.append('file', file);
        formData.append('dir', targetDir);
        await uploadFileAction(formData);
      }
      toast.success(`${files.length} files uploaded`);
      loadTree();
      loadGitStatus();
    } catch {
      toast.error("Upload failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreatePost() {
    if (!newPostData.title || !newPostData.slug) {
      toast.error("Title and Slug are required");
      return;
    }
    
    setLoading(true);
    try {
      const result = await performAction('create_post', { 
        slug: newPostData.slug, 
        title: newPostData.title, 
        description: newPostData.description 
      });
      if (result.success) {
        toast.success("Post created successfully");
        setShowCreateModal(false);
        setNewPostData({ title: '', slug: '', description: '' });
      }
    } catch (error: any) {
      toast.error(error.message || "Failed to create post");
    } finally {
      setLoading(false);
    }
  }

  const components = {
    ...clientMdxComponents,
    ModelViewer: (props: { url: string; [key: string]: unknown }) => {
      let url = props.url;
      const { type, slug } = getFileInfo();
      if (slug && url && typeof url === 'string' && !url.startsWith('http') && !url.startsWith('/') && !url.startsWith('data:')) {
        const normalizedUrl = url.startsWith('./') ? url.slice(2) : url;
        url = `/assets/${type}/${slug}/${normalizedUrl}?v=${previewVersion}`;
      }
      return <ModelViewerWrapper {...props} url={url} />;
    },
    img: ({ src, alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => {
      let finalSrc = src;
      const { type, slug } = getFileInfo();
      if (slug && src && typeof src === 'string' && !src.startsWith('http') && !src.startsWith('/') && !src.startsWith('data:')) {
        const normalizedSrc = src.startsWith('./') ? src.slice(2) : src;
        finalSrc = `/assets/${type}/${slug}/${normalizedSrc}?v=${previewVersion}`;
      }

      const isSvg = typeof finalSrc === 'string' && finalSrc.split('?')[0].toLowerCase().endsWith('.svg');

      if (isSvg && typeof finalSrc === 'string') {
        return (
          <object 
            data={finalSrc} 
            type="image/svg+xml" 
            className="rounded-lg my-8 w-full h-auto"
            aria-label={alt}
            style={{ display: 'block' }}
          >
            {alt}
          </object>
        );
      }

      return <img {...props} src={finalSrc as string} alt={alt} className="rounded-lg my-8 w-full" />;
    },
    Video: (props: any) => {
      const { type, slug } = getFileInfo();
      return <Video {...props} assetPath={`/assets/${type}/${slug}`} version={previewVersion} />;
    },
    Notebook: (props: React.ComponentProps<typeof Notebook>) => {
      const { slug } = getFileInfo();
      return (
        <Notebook
          {...props}
          slug={slug}
          isAuthor={true}
        />
      );
    }
  };

  const handleJsonVisualChange = (newData: any) => {
    setContent(JSON.stringify(newData, null, 2));
    setIsDirty(true);
  };

  const handleLinksVisualChange = (newData: Record<string, string>) => {
    setContent(JSON.stringify(newData, null, 2));
    setIsDirty(true);
  };

  const handleJsonRemoveProject = (index: number) => {
    setConfirmModal({
      isOpen: true,
      title: "Remove Project",
      message: "Are you sure you want to remove this project from the list?",
      confirmLabel: "Remove",
      confirmVariant: "danger",
      onConfirm: () => {
        setConfirmModal(null);
        try {
          const jsonData = JSON.parse(content);
          if (Array.isArray(jsonData)) {
            const newData = [...jsonData];
            newData.splice(index, 1);
            handleJsonVisualChange(newData);
            toast.success("Project removed from list");
          }
        } catch (e) {}
      },
      onCancel: () => setConfirmModal(null)
    });
  };

  // --- Drop target for Root ---
  const [{ isOverRoot }, dropToRoot] = useDrop(() => ({
    accept: ItemTypes.FILE,
    drop: (item: any, monitor) => {
      if (monitor.didDrop()) return;
      if (item.path.includes('/')) {
        handleMove(item.path, "");
      }
    },
    collect: (monitor) => ({
      isOverRoot: monitor.isOver({ shallow: true }) && monitor.canDrop(),
    }),
  }), [handleMove]);

  const rootRef = (el: HTMLDivElement | null) => {
    dropToRoot(el);
  };

  const renderNode = (node: FileNode) => (
    <div key={node.path}>
      <DraggableFile 
        node={node} 
        onSelect={setSelectedNode} 
        onDelete={handleDelete}
        onRename={handleRename}
        onMove={handleMove}
        onCompress={handleCompress}
        onDuplicate={handleDuplicate}
        onTranslate={(path) => setTranslateConfig({ isOpen: true, path })}
        onEditFrontmatter={handleEditFrontmatter}
        onDownloadDir={handleDownloadDir}
        selectedPath={selectedNode?.path || null}
        expandedPaths={expandedPaths}
        toggleExpand={toggleExpand}
        conflictedPaths={new Set(gitStatus.conflictedFiles || [])}
      />
    </div>
  );

  return (
    <div className="flex flex-col h-full overflow-hidden bg-white dark:bg-gray-900">
        {confirmConfig && <ConfirmModal {...confirmConfig} />}
        {inputConfig && <InputDialog {...inputConfig} />}
        {frontmatterConfig && <FrontmatterModal isOpen={frontmatterConfig.isOpen} data={frontmatterConfig.data} availableTags={availableTags} onSave={handleSaveFrontmatter} onCancel={() => setFrontmatterModal(null)} />}
        {translateConfig && <TranslateModal isOpen={translateConfig.isOpen} currentPath={translateConfig.path} onConfirm={(locales) => handleTranslate(translateConfig.path, locales)} onCancel={() => setTranslateConfig(null)} />}
        
        <div className="flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 border-b border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50">
          <div className="flex items-center gap-2 sm:gap-4 overflow-hidden">
            <button 
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              className="p-2 hover:bg-gray-200 dark:hover:bg-gray-800 rounded-lg transition-colors"
            >
              <Menu className="w-5 h-5 text-gray-600 dark:text-gray-400" />
            </button>
            <div className="flex items-center gap-2 shrink-0">
              <FileText className="w-5 h-5 text-blue-500 hidden sm:block" />
              <span className="font-bold text-gray-900 dark:text-white text-sm sm:text-base">Editor</span>
            </div>
            {selectedNode && (
              <div className="flex items-center text-xs text-gray-500 dark:text-gray-400 overflow-hidden">
                <ChevronRight className="w-4 h-4 shrink-0" />
                <span className={`font-mono truncate content-center ${isDirty ? 'italic' : ''}`}>
                  {selectedNode.name}{isDirty ? '*' : ''}
                </span>
              </div>
            )}
            {articleSlug && (
              <div 
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 select-none ml-2 shrink-0"
                title={`Active writing time: ${formatWritingTime(writingSeconds)} (tracked in PostgreSQL)`}
              >
                <Clock className="w-3.5 h-3.5 text-blue-500" />
                <span className="font-mono">{formatWritingTime(writingSeconds)}</span>
              </div>
            )}
          </div>
          
          <div className="flex items-center gap-1 sm:gap-2">
            {(isMdx || (isJson && hasVisualEditor)) && (
              <div className="flex bg-gray-200 dark:bg-gray-800 rounded-lg p-1 mr-2 lg:mr-4">
                {isMdx ? (
                  <>
                    <button onClick={() => setPreviewMode('edit')} className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs font-bold rounded-md transition-all ${previewMode === 'edit' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Edit</button>
                    <button onClick={() => setPreviewMode('split')} className={`hidden sm:block px-3 py-1 text-xs font-bold rounded-md transition-all ${previewMode === 'split' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Split</button>
                    <button onClick={() => setPreviewMode('preview')} className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs font-bold rounded-md transition-all ${previewMode === 'preview' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Prev</button>
                  </>
                ) : isNotebookJson ? (
                  <>
                    <button onClick={() => setPreviewMode('edit')} className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs font-bold rounded-md transition-all ${previewMode === 'edit' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Source</button>
                    <button onClick={() => setPreviewMode('split')} className={`hidden sm:block px-3 py-1 text-xs font-bold rounded-md transition-all ${previewMode === 'split' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Split</button>
                    <button onClick={() => setPreviewMode('visual')} className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs font-bold rounded-md transition-all ${previewMode === 'visual' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Notebook</button>
                  </>
                ) : (
                  <>
                    <button onClick={() => setPreviewMode('edit')} className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs font-bold rounded-md transition-all ${previewMode === 'edit' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Source</button>
                    <button onClick={() => setPreviewMode('visual')} className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs font-bold rounded-md transition-all ${previewMode === 'visual' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-white' : 'text-gray-500 hover:text-gray-700'}`}>Visual</button>
                  </>
                )}
              </div>
            )}
            
            <button
              onClick={handlePreview}
              disabled={!selectedNode || !selectedNode.path.endsWith('.mdx')}
              className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg font-bold transition-all text-sm border ${
                selectedNode?.path.endsWith('.mdx') 
                  ? 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50' 
                  : 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-400 opacity-50 cursor-not-allowed'
              }`}
            >
              <ExternalLink className="w-4 h-4" />
              <span className="hidden sm:inline">Preview</span>
            </button>

            <button
              onClick={() => setAutosave(!autosave)}
              className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm border ${
                autosave 
                  ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400' 
                  : 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-400'
              }`}
              title={autosave ? "Autosave ON" : "Autosave OFF"}
            >
              {autosave ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
              <span className="hidden lg:inline">Autosave</span>
            </button>

            <button
              onClick={toggleVimMode}
              className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg font-mono font-bold transition-all text-xs sm:text-sm border ${
                vimMode 
                  ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300' 
                  : 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-400'
              }`}
              title={vimMode ? "Vim Mode ON (:w to save) - Click to toggle" : "Vim Mode OFF - Click to enable"}
            >
              <span>VIM</span>
              <span className="text-[10px] hidden sm:inline">{vimMode ? 'ON' : 'OFF'}</span>
            </button>
            

            <button
              onClick={() => handleSave()}
              disabled={saving || (!isMdx && !isJson && !isTxt && !isHtml && !isCss && !isJs)}
              className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg font-bold transition-all text-sm border ${
                isDirty 
                  ? 'bg-blue-600 border-blue-500 text-white' 
                  : 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-500'
              }`}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span className="hidden sm:inline">Save</span>
            </button>
          </div>
        </div>

        <div className="flex flex-1 overflow-hidden relative">
          {/* Sidebar */}
          <div className={`
            ${isSidebarOpen ? 'w-full lg:w-80 border-r' : 'w-0 overflow-hidden border-0'} 
            absolute lg:relative z-40 h-full border-gray-200 dark:border-gray-800 
            flex flex-col bg-gray-50 dark:bg-gray-900 transition-all duration-300 ease-in-out
          `}>
            <div className="min-w-full lg:min-w-[20rem] flex flex-col h-full">
              {/* Tabs */}
              <div className="flex p-2 bg-gray-100 dark:bg-gray-800/50">
                <button 
                  onClick={() => setSidebarTab('files')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 m-1 rounded-lg text-xs font-bold transition-all ${sidebarTab === 'files' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-gray-50' : 'text-gray-500 hover:text-gray-700'}`}
                >
                  <Folder className="w-3.5 h-3.5" /> Files
                </button>
                <button 
                  onClick={() => setSidebarTab('git')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 m-1 rounded-lg text-xs font-bold transition-all border-2 ${
                    sidebarTab === 'git' 
                      ? `bg-white dark:bg-gray-700 text-blue-600 dark:text-gray-50 ${gitStatus.status !== 'Clean' ? 'border-red-500/50' : 'border-transparent'}` 
                      : gitStatus.status !== 'Clean'
                        ? 'border-red-500/50 text-red-600 dark:text-red-400 bg-red-50/50 dark:bg-red-900/10'
                        : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <GitBranch className={`w-3.5 h-3.5 ${gitStatus.status !== 'Clean' ? 'text-red-500' : ''}`} /> Source & Deploy
                </button>
              </div>

              {sidebarTab === 'files' ? (
                <>
                  <div className="p-3 border-b border-gray-200 dark:border-gray-800 flex flex-col gap-2">
                    <button 
                      onClick={() => setShowCreateModal(true)}
                      className="w-full flex items-center justify-between p-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition-all"
                    >
                      <div className="flex items-center gap-2">
                        <PenSquare className="w-4 h-4" />
                        <span>New Article</span>
                      </div>
                      <span 
                        className="text-[10px] bg-white/20 px-2 py-0.5 rounded-md font-mono"
                        title={`${articleStats.publishedTranslations}/${articleStats.totalTranslations} translations published`}
                      >
                        {articleStats.published}/{articleStats.total}
                      </span>
                    </button>
                    <div className="flex gap-2">
                      <button onClick={handleCreateFile} className="flex-1 flex items-center justify-center gap-2 p-2 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-bold hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-all">
                        <File className="w-3.5 h-3.5" /> File
                      </button>
                      <button onClick={handleCreateFolder} className="flex-1 flex items-center justify-center gap-2 p-2 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-bold hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-all">
                        <FolderPlus className="w-3.5 h-3.5" /> Folder
                      </button>
                      <button onClick={() => fileInputRef.current?.click()} className="flex-1 flex items-center justify-center gap-2 p-2 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-bold hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-all" title="Upload Files">
                        <Upload className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => zipInputRef.current?.click()} className="flex-1 flex items-center justify-center gap-2 p-2 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-bold hover:bg-gray-100 dark:hover:bg-gray-800 text-purple-600 dark:text-purple-400 transition-all" title="Upload ZIP">
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input type="file" ref={fileInputRef} multiple className="hidden" onChange={handleUpload} />
                    <input type="file" ref={zipInputRef} accept=".zip" className="hidden" onChange={handleUploadZip} />
                  </div>
                  
                  <div 
                    ref={rootRef}
                    className={`flex-1 overflow-y-auto p-2 transition-colors ${isOverRoot ? 'bg-blue-50/50 dark:bg-blue-900/10 ring-2 ring-blue-500 ring-inset' : ''}`}
                  >
                    {loading && tree.length === 0 ? (
                      <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin text-blue-500" /></div>
                    ) : (
                      <div className="space-y-4">
                        {/* 1. Public */}
                        {publicSection.length > 0 && (
                          <div className="space-y-1">
                            <div className="px-2 pt-1 pb-1 flex items-center justify-between text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest select-none">
                              <span>Public</span>
                              <span className="text-[9px] font-mono opacity-70 font-semibold">{publicSection.length}</span>
                            </div>
                            <div className="space-y-0.5">
                              {publicSection.map(renderNode)}
                            </div>
                          </div>
                        )}

                        {/* 2. Categories */}
                        {categoriesSection.length > 0 && (
                          <div className="space-y-1">
                            <div className="px-2 pt-1 pb-1 flex items-center justify-between text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest select-none">
                              <span>Categories</span>
                              <span className="text-[9px] font-mono opacity-70 font-semibold">{categoriesSection.length}</span>
                            </div>
                            <div className="space-y-0.5">
                              {categoriesSection.map(renderNode)}
                            </div>
                          </div>
                        )}

                        {/* 3. Articles without categories */}
                        {articlesSection.length > 0 && (
                          <div className="space-y-1">
                            <div className="px-2 pt-1 pb-1 flex items-center justify-between text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest select-none">
                              <span>Articles</span>
                              <span className="text-[9px] font-mono opacity-70 font-semibold">{articlesSection.length}</span>
                            </div>
                            <div className="space-y-0.5">
                              {articlesSection.map(renderNode)}
                            </div>
                          </div>
                        )}

                        {/* 4. Top-level files */}
                        {rootFilesSection.length > 0 && (
                          <div className="space-y-1">
                            <div className="px-2 pt-1 pb-1 flex items-center justify-between text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest select-none">
                              <span>Files</span>
                              <span className="text-[9px] font-mono opacity-70 font-semibold">{rootFilesSection.length}</span>
                            </div>
                            <div className="space-y-0.5">
                              {rootFilesSection.map(renderNode)}
                            </div>
                          </div>
                        )}

                        {tree.length === 0 && !loading && (
                          <div className="text-center p-8 text-gray-400 text-xs italic">
                            Empty directory
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="p-3 border-t border-gray-200 dark:border-gray-800 flex items-center gap-2 bg-gray-50/50 dark:bg-gray-900/50">
                    <button 
                      onClick={handleUndo}
                      disabled={undoStack.length === 0}
                      title="Undo"
                      className="flex-1 flex items-center justify-center gap-1.5 p-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 disabled:opacity-30 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all text-xs font-bold text-gray-600 dark:text-gray-400"
                    >
                      <Undo2 className="w-3.5 h-3.5" /> Undo
                    </button>
                    <button 
                      onClick={handleRedo}
                      disabled={redoStack.length === 0}
                      title="Redo"
                      className="flex-1 flex items-center justify-center gap-1.5 p-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 disabled:opacity-30 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all text-xs font-bold text-gray-600 dark:text-gray-400"
                    >
                      <Redo2 className="w-3.5 h-3.5" /> Redo
                    </button>

                    <div className="relative">
                      <button 
                        type="button"
                        title="Sort files"
                        className="p-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all text-gray-600 dark:text-gray-400 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowUpDown className="w-3.5 h-3.5" />
                      </button>
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as any)}
                        title="Sort files"
                        aria-label="Sort files"
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      >
                        <option value="name-asc" className="dark:bg-gray-900">Name (A-Z)</option>
                        <option value="name-desc" className="dark:bg-gray-900">Name (Z-A)</option>
                        <option value="date-desc" className="dark:bg-gray-900">Date (Newest)</option>
                        <option value="date-asc" className="dark:bg-gray-900">Date (Oldest)</option>
                        <option value="mtime-desc" className="dark:bg-gray-900">Last Edit (Newest)</option>
                        <option value="mtime-asc" className="dark:bg-gray-900">Last Edit (Oldest)</option>
                        <option value="status-draft" className="dark:bg-gray-900">Status (Drafts first)</option>
                        <option value="status-published" className="dark:bg-gray-900">Status (Published first)</option>
                      </select>
                    </div>

                    <button 
                      onClick={() => { loadTree(); loadGitStatus(); }}
                      title="Refresh"
                      className="p-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all text-gray-600 dark:text-gray-400"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex-1 overflow-y-auto p-4 space-y-6">
                  {/* Active Remote Indicator & Banner */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Active Remote</h4>
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${
                        gitRemote === 'rock' 
                          ? 'bg-purple-50 text-purple-600 border-purple-200 dark:bg-purple-900/30 dark:text-purple-400 dark:border-purple-800' 
                          : 'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800'
                      }`}>
                        {gitRemoteLoading ? 'Loading...' : gitRemote}
                      </span>
                    </div>

                    <div className="bg-white dark:bg-gray-800 rounded-xl p-3 border border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3 shadow-sm">
                      <div className="flex items-center gap-2.5 overflow-hidden">
                        <div className={`p-2 rounded-lg ${
                          gitRemote === 'rock' ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400' : 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400'
                        }`}>
                          {gitRemote === 'rock' ? <Server className="w-4 h-4" /> : <GitBranch className="w-4 h-4" />}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-[10px] font-bold text-gray-700 dark:text-gray-200 capitalize truncate">
                            {gitRemote === 'rock' ? 'Rock Server' : 'GitHub Repository'}
                          </span>
                          <span className="text-[9px] text-gray-400 font-mono truncate">
                            {gitRemote === 'rock' ? 'ssh://rockbp' : 'github.com'}
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={handleGitSwitch}
                        disabled={gitOperation !== 'none'}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 hover:bg-blue-50 dark:hover:bg-blue-900/30 text-gray-700 dark:text-gray-200 hover:text-blue-600 dark:hover:text-blue-400 border border-gray-200 dark:border-gray-600 text-xs font-bold transition-all disabled:opacity-50 flex-shrink-0"
                        title="Switch remote between github and rock"
                      >
                        {gitOperation === 'switch' ? (
                          <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin" />
                        ) : (
                          <ArrowLeftRight className="w-3.5 h-3.5 text-blue-500" />
                        )}
                        <span>Switch</span>
                      </button>
                    </div>

                    {gitRemoteError && (
                      <div className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 p-2.5 rounded-xl text-xs border border-red-200 dark:border-red-800/50 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-500" />
                        <div className="flex-1 break-words text-[10px] leading-relaxed">{gitRemoteError}</div>
                      </div>
                    )}
                  </div>

                  {/* Merge Conflict Resolution in Sidebar */}
                  {gitStatus.hasConflicts && (
                    <div className="bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 rounded-xl p-3 space-y-3">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-500 animate-pulse" />
                        <span className="text-xs font-bold text-red-700 dark:text-red-300">
                          Merge Conflict ({gitStatus.conflictedFiles?.length || 0})
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={handleCompleteConflict}
                          disabled={gitOperation !== 'none' || (gitStatus.conflictedFiles && gitStatus.conflictedFiles.length > 0)}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50"
                        >
                          Complete
                        </button>
                        <button
                          onClick={handleAbortConflict}
                          disabled={gitOperation !== 'none'}
                          className="flex-1 py-1.5 px-2 rounded-lg border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 text-[11px] font-bold disabled:opacity-50"
                        >
                          Abort
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Git Operations */}
                  <div className="space-y-3">
                    <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest px-1">Repository Control</h4>
                    <div className="grid grid-cols-2 gap-2">
					<button 
                        onClick={handleGitCommit}
                        disabled={gitOperation !== 'none' || gitStatus.status === 'Clean'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-800 hover:border-blue-500 transition-all group disabled:opacity-50"
                      >
                        <GitCommit className="w-5 h-5 text-blue-500 group-hover:scale-110 transition-transform" />
                        <span className="text-[10px] font-bold">Commit</span>
                        <span className="text-[8px] text-gray-400 text-center leading-tight">Save snapshot</span>
                      </button>
                      <button 
                        onClick={handleGitPush}
                        disabled={gitOperation !== 'none'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-800 hover:border-green-500 transition-all group disabled:opacity-50"
                      >
                        <Send className="w-5 h-5 text-green-500 group-hover:scale-110 transition-transform" />
                        <span className="text-[10px] font-bold">Push</span>
                        <span className="text-[8px] text-gray-400 text-center leading-tight">Sync to remote</span>
                      </button>
                      <button 
                        onClick={handleGitPull}
                        disabled={gitOperation !== 'none'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-800 hover:border-orange-500 transition-all group disabled:opacity-50"
                      >
                        <GitPullRequest className="w-5 h-5 text-orange-500 group-hover:scale-110 transition-transform" />
                        <span className="text-[10px] font-bold">Pull (Rebase)</span>
                        <span className="text-[8px] text-gray-400 text-center leading-tight">Get remote changes</span>
                      </button>
                      <button 
                        onClick={handleGitStash}
                        disabled={gitOperation !== 'none' || gitStatus.status === 'Clean'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-800 hover:border-amber-500 transition-all group disabled:opacity-50"
                      >
                        <Archive className="w-5 h-5 text-amber-500 group-hover:scale-110 transition-transform" />
                        <span className="text-[10px] font-bold">Stash</span>
                        <span className="text-[8px] text-gray-400 text-center leading-tight">Save work for later</span>
                      </button>
                      <button 
                        onClick={handleGitPop}
                        disabled={gitOperation !== 'none'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-800 hover:border-amber-500 transition-all group disabled:opacity-50"
                      >
                        <ArchiveRestore className="w-5 h-5 text-amber-500 group-hover:scale-110 transition-transform" />
                        <span className="text-[10px] font-bold">Stash Pop</span>
                        <span className="text-[8px] text-gray-400 text-center leading-tight">Restore stashed work</span>
                      </button>
                      <button 
                        onClick={handleGitReset}
                        disabled={gitOperation !== 'none'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-800 hover:border-red-500 transition-all group disabled:opacity-50"
                      >
                        <RotateCcw className="w-5 h-5 text-red-500 group-hover:scale-110 transition-transform" />
                        <span className="text-[10px] font-bold">Hard Reset</span>
                        <span className="text-[8px] text-red-400 text-center leading-tight">Discard all changes</span>
                      </button>
                      <button
                        onClick={handleDeploy}
                        disabled={gitOperation !== 'none' || deployStatus.isActive}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-purple-50 dark:bg-purple-900/10 border border-purple-200 dark:border-purple-800 hover:border-purple-500 transition-all group disabled:opacity-50"
                      >
                        {deployStatus.isActive ? <RefreshCw className="w-5 h-5 text-purple-500 animate-spin" /> : <Rocket className="w-5 h-5 text-purple-500 group-hover:scale-110 transition-transform" />}
                        <span className="text-[10px] font-bold">Deploy</span>
                        <span className="text-[8px] text-purple-400 text-center leading-tight">Rebuild & Restart</span>
                      </button>
                      <button
                        onClick={handleRestartService}
                        disabled={gitOperation !== 'none'}
                        className="flex flex-col items-center justify-center gap-1 p-3 rounded-xl bg-orange-50 dark:bg-orange-900/10 border border-orange-200 dark:border-orange-800 hover:border-orange-500 transition-all group disabled:opacity-50"
                      >
                        <RotateCw className="w-5 h-5 text-orange-500 group-hover:rotate-180 transition-transform duration-500" />
                        <span className="text-[10px] font-bold">Restart</span>
                        <span className="text-[8px] text-orange-400 text-center leading-tight">Live Service</span>
                      </button>
                      </div>
                      </div>
                  {/* Git Status */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between px-1">
                      <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Git Status & Version</h4>
                      {gitStatus.hash && (
                        <span className="text-[10px] font-mono font-black text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 px-2 py-0.5 rounded-full border border-blue-100 dark:border-blue-800/50 tracking-wider">
                          {gitStatus.hash}
                        </span>
                      )}
                    </div>
                    
                    {gitStatus.status === 'Clean' && !gitStatus.diff && (
                      <div className="bg-gray-100 dark:bg-gray-800/80 rounded-xl p-3 font-mono text-[10px] border border-gray-200 dark:border-gray-800 leading-relaxed">
                        <div className="flex items-center gap-2 text-green-600">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Working directory clean
                        </div>
                      </div>
                    )}

                    {gitStatus.diff && (
                      <div className="bg-gray-900 rounded-xl p-3 font-mono text-[9px] border border-gray-800 leading-tight overflow-x-auto whitespace-pre text-gray-300">
                        {gitStatus.diff}
                      </div>
                    )}
                  </div>

                  {/* Deploy Logs */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between px-1">
                      <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Deployment Monitor</h4>
                      <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${deployStatus.isActive ? 'bg-green-100 text-green-700 animate-pulse' : 'bg-gray-200 text-gray-600'}`}>
                        {deployStatus.isActive ? 'In Progress' : 'Idle'}
                      </div>
                    </div>
                    <div className="bg-gray-950 rounded-xl border border-gray-800 overflow-hidden">
                      <div className="flex items-center gap-2 px-3 py-2 bg-gray-900/50 border-b border-gray-800">
                        <TerminalIcon className="w-3 h-3 text-gray-500" />
                        <span className="text-[10px] font-bold text-gray-500 uppercase">Console Output</span>
                      </div>
                      <div className="p-3 font-mono text-[9px] leading-normal text-green-500 h-40 overflow-y-auto whitespace-pre-wrap">
                        {deployStatus.logs || "No recent deployment logs found."}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Overlay for mobile sidebar */}
          {isSidebarOpen && (
            <div 
              className="lg:hidden absolute inset-0 z-30 bg-black/60"
              onClick={() => setIsSidebarOpen(false)}
            />
          )}

          {/* Merge Conflict Banner */}
          {gitStatus.hasConflicts && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-300 dark:border-amber-700/60 p-3 sm:p-4 text-xs shrink-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-1.5 rounded-lg bg-amber-500 text-white shrink-0 animate-pulse">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="font-bold text-amber-900 dark:text-amber-200 text-sm">
                      Git Merge Conflict Detected ({gitStatus.conflictedFiles?.length || 0} file(s) in conflict)
                    </span>
                    <p className="text-amber-700 dark:text-amber-300 text-[11px] mt-0.5">
                      Choose an action per file, or open & edit conflict markers directly, then complete the merge.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <button
                    onClick={handleAbortConflict}
                    disabled={gitOperation !== 'none'}
                    className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-bold transition-all disabled:opacity-50"
                  >
                    Abort Merge
                  </button>
                  <button
                    onClick={handleCompleteConflict}
                    disabled={gitOperation !== 'none' || (gitStatus.conflictedFiles && gitStatus.conflictedFiles.length > 0)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-all disabled:opacity-50"
                    title={gitStatus.conflictedFiles && gitStatus.conflictedFiles.length > 0 ? "Resolve all files before completing" : "Commit/continue merge"}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Complete Merge</span>
                  </button>
                </div>
              </div>

              {gitStatus.conflictedFiles && gitStatus.conflictedFiles.length > 0 && (
                <div className="mt-3 grid grid-cols-1 gap-2 pt-2 border-t border-amber-200 dark:border-amber-800/40">
                  {gitStatus.conflictedFiles.map(file => (
                    <div key={file} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2 bg-white dark:bg-gray-900 rounded-lg border border-amber-200 dark:border-amber-800/50">
                      <div className="flex items-center gap-2 font-mono text-gray-800 dark:text-gray-200 font-bold truncate">
                        <span className="px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 text-[10px]">CONFLICT</span>
                        <span className="truncate">{file}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleOpenConflictedFile(file)}
                          className="px-2.5 py-1 rounded bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 text-gray-700 dark:text-gray-300 text-[11px] font-bold"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleResolveConflict(file, 'ours')}
                          disabled={gitOperation !== 'none'}
                          className="px-2.5 py-1 rounded bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 border border-blue-200 dark:border-blue-800 text-[11px] font-bold"
                          title="Keep our local version"
                        >
                          Accept Ours
                        </button>
                        <button
                          onClick={() => handleResolveConflict(file, 'theirs')}
                          disabled={gitOperation !== 'none'}
                          className="px-2.5 py-1 rounded bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 hover:bg-purple-100 border border-purple-200 dark:border-purple-800 text-[11px] font-bold"
                          title="Accept remote version"
                        >
                          Accept Theirs
                        </button>
                        <button
                          onClick={() => handleResolveConflict(file, 'mark-resolved')}
                          disabled={gitOperation !== 'none'}
                          className="px-2.5 py-1 rounded bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold"
                          title="Mark this file as resolved (git add)"
                        >
                          Mark Resolved
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Main Content */}
          <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-white dark:bg-gray-950 min-h-0">
            {selectedNode ? (
              <>
                {(isMdx || isJson || isTxt) ? (
                  <>
                    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden h-full min-h-0">
                      {/* Visual Editor View */}
                      {isJson && hasVisualEditor && (previewMode === 'visual' || (isNotebookJson && previewMode === 'split')) && (
                        <div className={`flex-1 overflow-y-auto bg-gray-50/50 dark:bg-gray-900/10 ${isNotebookJson && previewMode === 'split' ? 'order-1 lg:order-2' : ''}`}>
                          {(() => {
                            try {
                              const jsonData = JSON.parse(content || '{}');
                              if (selectedNode?.name === 'projects.json') {
                                const isValid = Array.isArray(jsonData) || (typeof jsonData === 'object' && jsonData !== null);
                                if (isValid) {
                                  return (
                                    <ProjectsVisualEditor 
                                      data={jsonData} 
                                      onChange={handleJsonVisualChange} 
                                      onRemoveRequest={handleJsonRemoveProject}
                                      setConfirmModal={setConfirmModal}
                                      setInputConfig={setInputConfig} 
                                      availableTags={availableTags} 
                                    />
                                  );
                                }
                                return <div className="p-12 text-center text-gray-500">Visual editor is not available for this JSON file.</div>;
                              } else if (selectedNode?.name === 'links.json') {
                                const linksData = (typeof jsonData === 'object' && jsonData !== null && !Array.isArray(jsonData)) ? jsonData : {};
                                return <LinksVisualEditor data={linksData} onChange={handleLinksVisualChange} setConfirmModal={setConfirmModal} />;
                              } else if (isNotebookJson) {
                                return (
                                  <div className="p-4 sm:p-8 max-w-4xl mx-auto w-full">
                                    <Notebook
                                      key={selectedNode?.path}
                                      src={selectedNode?.path}
                                      initialData={jsonData}
                                      isAuthor={true}
                                      editable={true}
                                      onSave={async (savedData) => {
                                        const formatted = JSON.stringify(savedData, null, 2);
                                        setContent(formatted);
                                        setIsDirty(false);
                                        try {
                                          if (selectedNode) {
                                            await saveContentAction(selectedNode.path, formatted);
                                          }
                                          loadGitStatus();
                                          return { success: true };
                                        } catch (err: unknown) {
                                          const e = err instanceof Error ? err : new Error(String(err));
                                          return { success: false, error: e.message };
                                        }
                                      }}
                                    />
                                  </div>
                                );
                              }
                              return <div className="p-12 text-center text-gray-500">Visual editor is not available for this JSON file.</div>;
                            } catch (e) {
                              return <div className="p-12 text-center text-red-500 font-mono text-sm">Invalid JSON syntax. Please fix in Source mode.</div>;
                            }
                          })()}
                        </div>
                      )}

                      {/* MDX Preview View */}
                      {isMdx && (previewMode === 'preview' || previewMode === 'split') && (
                        <div className={`flex-1 overflow-y-auto p-4 sm:p-8 order-1 lg:order-2 ${previewMode === 'split' ? 'bg-gray-50/30 dark:bg-gray-900/10' : ''}`}>
                          {selectedNode?.path.startsWith('public/cv') ? (
                            <CVClient content={content} />
                          ) : (
                            <div className="max-w-none prose prose-neutral dark:prose-invert">
                              {mdxSource && <MDXRemote {...mdxSource} components={components} />}
                            </div>
                          )}
                        </div>
                      )}
                      
                      {/* Source Editor View */}
                      {(previewMode === 'edit' || ((isMdx || isNotebookJson) && previewMode === 'split') || (isJson && !isNotebookJson && previewMode !== 'visual') || isHtml || isCss || isJs) && (
                        <div className={`relative z-0 isolate flex-1 flex flex-col min-h-0 order-2 lg:order-1 overflow-hidden ${previewMode === 'split' ? 'border-t lg:border-t-0 lg:border-r border-gray-200 dark:border-gray-800' : ''}`}>
                          <CodeMirror
                            value={content}
                            height="100%"
                            indentWithTab={false}
                            className="flex-1 h-full overflow-hidden text-base sm:text-sm"
                            theme={currentTheme === 'dark' ? oneDark : 'light'}
                            extensions={codeMirrorExtensions}
                            onChange={(val) => {
                              lastActivityRef.current = Date.now();
                              setContent(val);
                              setIsDirty(true);
                            }}
                            onCreateEditor={(view) => {
                              editorViewRef.current = view;
                              if (vimMode) {
                                ensureInsertMode(view);
                              }
                            }}
                            onFocus={() => {
                              if (vimMode && editorViewRef.current) {
                                ensureInsertMode(editorViewRef.current);
                              }
                            }}
                            basicSetup={{
                              lineNumbers: true,
                              foldGutter: true,
                              dropCursor: false,
                              allowMultipleSelections: false,
                              indentOnInput: true,
                              bracketMatching: true,
                              closeBrackets: true,
                              autocompletion: true,
                              rectangularSelection: true,
                              crosshairCursor: false,
                              highlightActiveLine: true,
                              highlightSelectionMatches: true,
                              closeBracketsKeymap: true,
                              defaultKeymap: true,
                              searchKeymap: true,
                              historyKeymap: true,
                              foldKeymap: true,
                              completionKeymap: true,
                              lintKeymap: false,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
                    {isImage ? (
                      <img 
                        src={selectedNode.path.startsWith('public/') ? `/${selectedNode.path}` : `/assets/blog/${selectedNode.path}`} 
                        alt={selectedNode.name} 
                        className="max-w-full max-h-[60vh] object-contain rounded-lg border border-gray-200 dark:border-gray-800 mb-8" 
                      />
                    ) : (
                      <div className="p-8 rounded-full bg-gray-100 dark:bg-gray-800 mb-6 border border-gray-200 dark:border-gray-700">
                        {(() => {
                          const Icon = getFileIcon(selectedNode.name);
                          return <Icon className="w-16 h-16 text-gray-400" />;
                        })()}
                      </div>
                    )}
                    <h3 className="text-xl font-bold mb-2">{selectedNode.name}</h3>
                    {selectedNode.type === 'file' && (
                      <div className="flex items-center gap-4 text-gray-500 mb-6">
                        <span className="px-2 py-0.5 rounded border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-xs font-mono">
                          {formatSize(selectedNode.size)}
                        </span>
                        <span className="text-xs uppercase tracking-widest">{selectedNode.name.split('.').pop()}</span>
                      </div>
                    )}
                    <div className="flex gap-3">
                      <a 
                        href={selectedNode.path.startsWith('public/') ? `/${selectedNode.path}` : `/assets/blog/${selectedNode.path}`}
                        download
                        className="flex items-center gap-2 px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-colors font-bold text-sm"
                      >
                        <Download className="w-4 h-4" /> Download
                      </a>
                      <button 
                        onClick={() => handleRename(selectedNode.path)}
                        className="flex items-center gap-2 px-6 py-2 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 rounded-xl transition-colors font-bold text-sm"
                      >
                        <PenSquare className="w-4 h-4" /> Rename
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-gray-500 space-y-4 px-6 text-center">
                <div className="p-6 rounded-full bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                  <Plus className="w-12 h-12 text-gray-300 dark:text-gray-600" />
                </div>
                <p className="text-lg font-bold text-gray-900 dark:text-white">Select a file to begin</p>
                <p className="text-sm max-w-xs text-gray-500 dark:text-gray-400">Choose a file from the sidebar or create a new article to get started.</p>
                <div className="flex flex-wrap items-center justify-center gap-6 pt-8 text-xs text-gray-400 font-medium">
                  <div className="flex items-center gap-2">
                    <kbd className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 font-mono">Ctrl+S</kbd>
                    <span>Quick Save</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <ArrowRight className="w-3 h-3" />
                    <span>Drag & Drop files</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Create Post Modal */}
        {showCreateModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 w-full max-w-md overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between bg-gray-50/50 dark:bg-gray-900/50">
                <h3 className="font-bold text-gray-900 dark:text-white">New Article</h3>
                <button onClick={() => setShowCreateModal(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Title</label>
                  <input 
                    type="text" 
                    value={newPostData.title}
                    onChange={(e) => {
                      const title = e.target.value;
                      const slug = title.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');
                      setNewPostData(prev => ({ ...prev, title, slug }));
                    }}
                    placeholder="The Future of AI..."
                    className="w-full px-4 py-2 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Slug</label>
                  <input 
                    type="text" 
                    value={newPostData.slug}
                    onChange={(e) => setNewPostData(prev => ({ ...prev, slug: e.target.value }))}
                    placeholder="the-future-of-ai"
                    className="w-full px-4 py-2 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white transition-all font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Description</label>
                  <textarea 
                    value={newPostData.description}
                    onChange={(e) => setNewPostData(prev => ({ ...prev, description: e.target.value }))}
                    placeholder="Brief summary of the article..."
                    rows={3}
                    className="w-full px-4 py-2 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white transition-all resize-none"
                  />
                </div>
                <div className="pt-2 flex gap-3">
                  <button 
                    onClick={() => setShowCreateModal(false)}
                    className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-800 font-bold text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all"
                  >
                    Cancel
                  </button>
                  <button 
                    onClick={handleCreatePost}
                    disabled={loading || !newPostData.title || !newPostData.slug}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white font-bold transition-all flex items-center justify-center gap-2"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <PenSquare className="w-4 h-4" />}
                    Create
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}

// --- Main Editor Wrapper ---

export default function ContentEditor() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="flex items-center justify-center h-[500px]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <DndProvider backend={HTML5Backend}>
      <EditorInternal />
    </DndProvider>
  );
}
