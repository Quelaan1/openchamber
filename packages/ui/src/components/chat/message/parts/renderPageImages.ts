import React from 'react';

import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { isVSCodeRuntime } from '@/lib/desktop';
import { afterDelay } from '@/lib/timing/afterDelay';
import type { ToolPart } from '@/lib/opencode/model';
import {
    ImageGrantRequestError,
    loadPreparedImageAsDataUrl,
    prepareLocalMarkdownImages,
    resolveWorkspaceMarkdownImageSource,
} from '../../markdown/markdownImageAssets';

const LOCAL_IMAGE_RE = /(["'`])((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])(?:(?!\1)[^<>\n])*?\.(?:png|jpe?g|gif|webp))\1|url\(\s*((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])[^"'`<>()\s]*?\.(?:png|jpe?g|gif|webp))\s*\)/gi;
const PAGE_IMAGE_BUDGET_BYTES = 25 * 1024 * 1024;
const OLDER_SERVER_MAX_IMAGES = 12;
const PAGE_IMAGES_DEADLINE_MS = 30_000;
const GRANT_RETRY_DELAYS_MS = [300, 1_000, 2_000, 4_000];

export type PageImageProblem = 'missing' | 'too-heavy' | 'unreadable' | 'not-loaded';
type PageImageProblems = ReadonlyMap<string, PageImageProblem>;
const NO_PROBLEMS: PageImageProblems = new Map();

export function renderPageImageSources(html: string): string[] {
    const sources = new Set<string>();
    for (const match of html.matchAll(LOCAL_IMAGE_RE)) {
        const source = match[2] ?? match[3];
        if (source) sources.add(source);
    }
    return [...sources];
}

const DRAWING_MARKUP_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi;

export function drawnPageImageSources(html: string): ReadonlySet<string> {
    const markup = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(DRAWING_MARKUP_RE)].map(([match]) => match).join('\n');
    return new Set(renderPageImageSources(markup).filter((source) => !source.includes('${')));
}

const dataUrlBytes = (url: string): number => Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4);

export function inlineRenderPageImages(html: string, images: ReadonlyMap<string, string>): string {
    return html.replace(LOCAL_IMAGE_RE, (match: string, quote: string | undefined, quoted: string | undefined, bare: string | undefined) => {
        const url = images.get(quoted ?? bare ?? '');
        if (!url) return match;
        return quote ? `${quote}${url}${quote}` : `url(${url})`;
    });
}

type PrepareImages = typeof prepareLocalMarkdownImages;

export function prepareRenderPageImages(
    request: Parameters<PrepareImages>[0] & { callId: string },
    prepare: PrepareImages = prepareLocalMarkdownImages,
): ReturnType<PrepareImages> {
    const { sources, directory, sessionId, messageId, signal } = request;
    return prepare(request).catch((error) => {
        const olderServer = error instanceof ImageGrantRequestError && error.status === 400;
        if (!olderServer || sources.length <= OLDER_SERVER_MAX_IMAGES || signal.aborted) throw error;
        return prepare({ sources: sources.slice(0, OLDER_SERVER_MAX_IMAGES), directory, sessionId, messageId, signal });
    });
}

const pause = (delayMs: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const stop = () => {
        cancel();
        reject(signal.reason);
    };
    const cancel = afterDelay(delayMs, () => {
        signal.removeEventListener('abort', stop);
        resolve();
    });
    signal.addEventListener('abort', stop, { once: true });
});

const mayPass = (error: unknown) => !(error instanceof ImageGrantRequestError) || error.status === 404 || error.status >= 500;

export async function retryImageGrant<T>(signal: AbortSignal, request: () => Promise<T>, delays: readonly number[] = GRANT_RETRY_DELAYS_MS): Promise<T> {
    for (const delayMs of delays) {
        try {
            return await request();
        } catch (error) {
            if (signal.aborted || !mayPass(error)) throw error;
        }
        await pause(delayMs, signal);
    }
    return request();
}

export async function runBeforeDeadline<T>(
    pageSignal: AbortSignal,
    deadlineMs: number,
    run: (signal: AbortSignal) => Promise<T>,
): Promise<{ value: T; timedOut: boolean }> {
    const controller = new AbortController();
    let timedOut = false;
    const stop = () => controller.abort(pageSignal.reason);
    const cancelDeadline = afterDelay(deadlineMs, () => {
        timedOut = true;
        controller.abort(new DOMException('Page images timed out', 'TimeoutError'));
    });
    if (pageSignal.aborted) stop();
    else pageSignal.addEventListener('abort', stop, { once: true });
    try {
        return { value: await run(controller.signal), timedOut };
    } finally {
        cancelDeadline();
        pageSignal.removeEventListener('abort', stop);
    }
}

async function loadRenderPageImages({ sources, sessionId, messageId, callId, directory, signal }: {
    sources: string[];
    sessionId: string;
    messageId: string;
    callId: string;
    directory: string;
    signal: AbortSignal;
}): Promise<{ images: Map<string, string>; problems: Map<string, PageImageProblem> }> {
    const images = new Map<string, string>();
    const problems = new Map<string, PageImageProblem>();
    const keep = (source: string) => (url: string) => {
        images.set(source, url);
    };
    if (isVSCodeRuntime()) {
        let bytes = 0;
        for (const source of sources) {
            const url = await resolveWorkspaceMarkdownImageSource(source, directory, signal).catch(() => undefined);
            if (!url) {
                problems.set(source, 'not-loaded');
                continue;
            }
            bytes += dataUrlBytes(url);
            if (bytes > PAGE_IMAGE_BUDGET_BYTES) {
                for (const left of sources.slice(sources.indexOf(source))) problems.set(left, 'too-heavy');
                break;
            }
            images.set(source, url);
        }
        return { images, problems };
    }
    const prepared = await retryImageGrant(signal, () => prepareRenderPageImages({ sources, directory, sessionId, messageId, callId, signal }));
    await Promise.all(sources.map((source) => {
        const image = prepared.get(source);
        if (image?.status !== 'ready') {
            problems.set(source, !image ? 'not-loaded' : image.status === 'error' ? 'unreadable' : image.status);
            return undefined;
        }
        return loadPreparedImageAsDataUrl(image, directory, signal).then(keep(source), () => {
            problems.set(source, 'not-loaded');
        });
    }));
    return { images, problems };
}

const MAX_REMEMBERED_CHARACTERS = 100 * 1024 * 1024;
const rememberedPages = new Map<string, { html: string; inlined: string }>();
let rememberedCharacters = 0;
const forgetPage = (partId: string) => {
    const page = rememberedPages.get(partId);
    if (!page) return;
    rememberedPages.delete(partId);
    rememberedCharacters -= page.inlined.length;
};
const rememberPage = (partId: string, html: string, inlined: string) => {
    forgetPage(partId);
    rememberedPages.set(partId, { html, inlined });
    rememberedCharacters += inlined.length;
    for (const oldest of rememberedPages.keys()) {
        if (rememberedCharacters <= MAX_REMEMBERED_CHARACTERS || oldest === partId) break;
        forgetPage(oldest);
    }
};

export function useRenderPageHtml(part: ToolPart, html: string): string | null {
    return useRenderPage(part, html).html;
}

export function useRenderPage(part: ToolPart, html: string) {
    return useRenderPageInDirectory(part, html, useEffectiveDirectory() ?? '');
}

export function useRenderPageHtmlInDirectory(part: ToolPart, html: string, directory: string): string | null {
    return useRenderPageInDirectory(part, html, directory).html;
}

function useRenderPageInDirectory(part: ToolPart, html: string, directory: string): { html: string | null; problems: PageImageProblems } {
    const sources = React.useMemo(() => renderPageImageSources(html), [html]);
    const [loaded, setLoaded] = React.useState<{ html: string; inlined: string; problems?: PageImageProblems } | null>(() => rememberedPages.get(part.id) ?? null);
    const { id: partId, sessionID: sessionId, messageID: messageId, callID: callId } = part;
    const drawn = React.useRef<{ partId: string; html: string } | null>(null);

    React.useEffect(() => {
        if (sources.length === 0 || (drawn.current?.partId === partId && drawn.current.html === html)) return;
        const remembered = rememberedPages.get(partId);
        if (remembered?.html === html) {
            setLoaded(remembered);
            return;
        }
        const controller = new AbortController();
        runBeforeDeadline(controller.signal, PAGE_IMAGES_DEADLINE_MS, (signal) => (
            loadRenderPageImages({ sources, sessionId, messageId, callId, directory, signal })
                .catch((error) => {
                    if (!controller.signal.aborted) console.warn(`[render.page] the images of page ${callId} could not be requested:`, error);
                    return { images: new Map<string, string>(), problems: new Map(sources.map((source) => [source, 'not-loaded' as const])) };
                })
        )).then(({ value: { images, problems: unloaded } }) => {
            if (controller.signal.aborted) return;
            const shown = drawnPageImageSources(html);
            const problems = new Map([...unloaded].filter(([source]) => shown.has(source)));
            drawn.current = { partId, html };
            const page = { html, inlined: inlineRenderPageImages(html, images), problems };
            if (problems.size === 0) rememberPage(partId, page.html, page.inlined);
            for (const [source, problem] of problems) console.warn(`[render.page] page ${callId} does not show ${source}: ${problem}`);
            setLoaded(page);
        });
        return () => controller.abort();
    }, [callId, directory, html, messageId, partId, sessionId, sources]);

    if (sources.length === 0) return { html, problems: NO_PROBLEMS };
    if (loaded?.html !== html) return { html: null, problems: NO_PROBLEMS };
    return { html: loaded.inlined, problems: loaded.problems ?? NO_PROBLEMS };
}
