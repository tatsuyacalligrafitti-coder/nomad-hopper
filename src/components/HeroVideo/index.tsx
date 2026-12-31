'use client'

import { useEffect, useRef, useState } from 'react'

// トップの映像。すべてウエマツが機内から撮影したもの（public/hero/）。
// 時間帯を足すときは CLIPS に1件加え、public/hero/ に
//   <id>_pc.mp4 / <id>_sp.mp4 / <id>_first_{pc,sp}.webp / <id>_last_{pc,sp}.webp
// を置く。
interface Clip {
  id: string
  from: number // この時刻から（端末の時計・0〜23時）
  caption: string
}

const CLIPS: Clip[] = [
  { id: 'dawn', from: 5, caption: '機内から、日の出　2026年12月29日　撮影：植松辰也' },
  { id: 'night', from: 17, caption: '成田空港を離陸　2026年12月19日　撮影：植松辰也' },
]

// from の昇順で、いまの時刻を含む最後の1件。どれより早い時刻は前日からの続きとして末尾を使う
export function clipForHour(hour: number): Clip {
  return [...CLIPS].reverse().find(c => hour >= c.from) ?? CLIPS[CLIPS.length - 1]
}

// 映像を差し替えたら上げる。端末に残った古い映像が流れるのを防ぐ
const ASSET_VERSION = 2

// 最後の画を見せておく時間と、最初に戻るときの溶け込みの時間（ミリ秒）
const HOLD_MS = 3000
const FADE_MS = 1200

interface Scene {
  clip: Clip
  size: 'pc' | 'sp'
  playable: boolean
}

interface Props {
  /** 検索が始まったあと。高さを縮め、最後の静止画だけにする */
  compact: boolean
}

export default function HeroVideo({ compact }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [scene, setScene] = useState<Scene | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [visible, setVisible] = useState(false)
  const [playing, setPlaying] = useState(false)

  // 意図的なパターン: 端末の時計・画面幅・通信や動きの設定というReact外部の状態を
  // マウント後に読む。サーバー側の表示とずれないよう effect 内で行う。
  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const shared = new URLSearchParams(window.location.search).has('q')
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    setScene({
      clip: clipForHour(new Date().getHours()),
      size: window.matchMedia('(max-width: 700px)').matches ? 'sp' : 'pc',
      playable: !(saveData || reduced || shared),
    })
  }, [])

  const showVideo = scene !== null && scene.playable && !compact

  // 自動再生を断られたとき（iPhoneの低電力モードなど）は静止画に切り替える
  useEffect(() => {
    if (!showVideo) return
    videoRef.current?.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'NotAllowedError') {
        setScene(s => (s ? { ...s, playable: false } : s))
      }
    })
  }, [showVideo])

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }

  useEffect(() => clearTimer, [showVideo])

  // 最後の画をしばらく見せ、下に敷いた最初の静止画へ溶け込ませてから、頭に戻して流す
  const loopAfterHold = () => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      setVisible(false)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        const v = videoRef.current
        if (!v) return
        v.currentTime = 0
        v.play().catch(() => setPlaying(false))
      }, FADE_MS)
    }, HOLD_MS)
  }

  const toggle = () => {
    const v = videoRef.current
    if (!v) return
    if (playing) {
      clearTimer()
      v.pause()
      setVisible(true)
      setPlaying(false)
    } else {
      v.play().catch(() => {})
    }
  }

  const src = scene ? `/hero/${scene.clip.id}` : ''
  const still = scene ? `${src}_${showVideo ? 'first' : 'last'}_${scene.size}.webp?v=${ASSET_VERSION}` : ''

  return (
    <section
      className={`relative w-full overflow-hidden bg-[#05070c] ${
        compact ? 'h-[200px]' : 'h-[500px] min-[701px]:h-[min(78vh,760px)] min-[701px]:min-h-[500px]'
      }`}
    >
      {scene && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={still}
          alt=""
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover object-[60%_100%] max-[700px]:object-[50%_100%]"
        />
      )}
      {showVideo && (
        <video
          ref={videoRef}
          src={`${src}_${scene.size}.mp4?v=${ASSET_VERSION}`}
          muted
          playsInline
          preload="auto"
          aria-hidden="true"
          onPlaying={() => { setVisible(true); setPlaying(true) }}
          onPause={(e) => { if (!e.currentTarget.ended) setPlaying(false) }}
          onEnded={loopAfterHold}
          className="absolute inset-0 h-full w-full object-cover object-[60%_100%] max-[700px]:object-[50%_100%]"
          style={{ opacity: visible ? 1 : 0, transition: `opacity ${FADE_MS}ms ease` }}
        />
      )}

      {/* 見出しを、どの場面の空の上でも読めるようにする薄い暗がり */}
      <div
        className={`absolute inset-0 pointer-events-none ${
          compact ? 'bg-[#0a1222]/55' : 'bg-gradient-to-b from-[#0a1222]/60 via-[#0a1222]/15 to-transparent'
        }`}
      />

      <div className={`absolute inset-x-0 mx-auto max-w-6xl px-6 text-white ${compact ? 'top-10' : 'top-16 min-[701px]:top-[17%]'}`}>
        <h1
          className={`font-bold leading-snug ${compact ? 'text-2xl' : 'text-3xl min-[701px]:text-5xl lg:text-6xl'}`}
          style={{ textShadow: '0 2px 14px rgba(0,0,0,0.45)' }}
        >
          世界は思ったより、<br className={compact ? 'hidden' : ''} />近い。
        </h1>
      </div>

      {scene && !compact && (
        <p
          className="absolute inset-x-0 bottom-12 mx-auto max-w-6xl px-6 text-[11px] min-[701px]:text-[13px] text-white"
          style={{ textShadow: '0 1px 5px rgba(0,0,0,0.85)' }}
        >
          {scene.clip.caption}
        </p>
      )}

      {showVideo && (
        <button
          type="button"
          onClick={toggle}
          className="absolute right-4 top-4 rounded-full border border-white/50 bg-black/45 px-4 py-2.5 text-[13px] text-white hover:bg-black/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {playing ? '一時停止' : '再生'}
        </button>
      )}
    </section>
  )
}
