import { genrePath } from '../lib/genreIcons'

/** スポットの印。地図の点と同じ色・同じ絵にして、一覧と地図を見比べやすくする */
export default function GenreIcon({ genre, className = 'w-9 h-9' }: { genre?: string; className?: string }) {
  return (
    <span className={`shrink-0 grid place-items-center rounded-full bg-spot/10 text-spot ${className}`} aria-hidden="true">
      <svg className="w-[55%] h-[55%]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={genrePath(genre)} /></svg>
    </span>
  )
}
