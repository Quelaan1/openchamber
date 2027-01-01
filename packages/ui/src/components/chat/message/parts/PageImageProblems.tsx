import { useI18n } from '@/lib/i18n';
import type { PageImageProblem } from './renderPageImages';

const REASON_KEYS = {
    missing: 'chat.htmlRender.image.missing',
    'too-heavy': 'chat.htmlRender.image.tooHeavy',
    unreadable: 'chat.htmlRender.image.unreadable',
    'not-loaded': 'chat.htmlRender.image.notLoaded',
} as const satisfies Record<PageImageProblem, string>;

const fileName = (source: string) => source.split(/[\\/]/).pop() || source;

export function PageImageProblems({ problems }: { problems: ReadonlyMap<string, PageImageProblem> }) {
    const { t } = useI18n();
    if (problems.size === 0) return null;
    return (
        <div role="status" className="mt-2 max-h-32 overflow-y-auto typography-meta text-[var(--status-error-text)]" data-html-render-images-not-shown="">
            <p>{t('chat.htmlRender.imagesNotShown')}</p>
            <ul>
                {[...problems].map(([source, problem]) => (
                    <li key={source} title={source} className="[overflow-wrap:anywhere]"><bdi>{fileName(source)}</bdi>: {t(REASON_KEYS[problem])}</li>
                ))}
            </ul>
        </div>
    );
}
