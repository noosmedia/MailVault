import { memo, useId } from 'react'

// A single silhouette per ridge keeps the tree line crisp at any display scale.
function woodland(left: number, right: number, ground: (x: number) => number, height: number): string {
  let path = `M${left + 70} 220`
  for (let x = left; x <= right; x += 2) {
    const y = Math.round(ground(x))
    const h = Math.round(height * (0.25 + 0.75 * Math.abs(Math.sin(x * 13.47))) * (0.7 + 0.3 * Math.cos(x * 3.2)))
    path += `L${x} ${y}l1 -${h} 1 ${h}`
  }
  return path + `L${right - 70} 220Z`
}

const west = woodland(0, 550, x => 130 + x * 0.103 + 5 * Math.sin(x / 28), 12)
const east = woodland(699, 1000, x => 189 - (x - 700) * 0.21 + 4 * Math.sin(x / 21), 15)
const stars = Array.from({ length: 95 }, (_, i) =>
  <circle key={i} cx={(i * 191) % 1000} cy={5 + (i * i * 7) % 107} r={i % 7 ? 0.68 : 1.28} opacity={0.28 + i % 6 / 8} />
)
const ripples = Array.from({ length: 32 }, (_, i) =>
  <path key={i} d={`M${585 + Math.round(35 * Math.sin(i * 42))} ${171 + i * 1.5}h${5 + i * 13 % 40}`} />
)

// The sky and water stretch across the banner. The disc and folded paper keep
// their proportions independently, including in the small theme previews.
export const Landscape = memo(function Landscape(): React.JSX.Element {
  const id = useId()
  const paint = (name: string): string => `url(#${id}-${name})`
  return (
    <div className="landscape" aria-hidden="true">
      <div className="sun" />
      <svg viewBox="0 0 1000 220" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id + '-lake'} x2="0" y2="1">
            <stop stopColor="#fcd9ad" /><stop offset=".24" stopColor="#87d4d7" /><stop offset="1" stopColor="#247c9b" />
          </linearGradient>
          <linearGradient id={id + '-alps'}>
            <stop stopColor="#11537b" /><stop offset=".4" stopColor="#297ca2" />
            <stop offset=".61" stopColor="#d59886" /><stop offset=".78" stopColor="#37688e" /><stop offset="1" stopColor="#174569" />
          </linearGradient>
          <linearGradient id={id + '-hills'}>
            <stop stopColor="#0d3659" /><stop offset=".46" stopColor="#115878" />
            <stop offset=".6" stopColor="#5d8898" /><stop offset=".78" stopColor="#175473" /><stop offset="1" stopColor="#0b314b" />
          </linearGradient>
          <path id={id + '-fir'} d="M0 0l-4 16 2-1-6 13 4-2-7 14 5-2-9 16 6-2-9 17 16-3v10h4V66l16 3-9-17 6 2-9-16 5 2-7-14 4 2-6-13 2 1z" />
        </defs>
        <g fill="#eaffff">{stars}</g>
        <g className="starlight" fill="#fff">
          <path d="M444 31l1.3 5.7L451 38l-5.7 1.3L444 45l-1.3-5.7L437 38l5.7-1.3zM896 42l1 4 4 1-4 1-1 4-1-4-4-1 4-1zM571 22l1 4 4 1-4 1-1 4-1-4-4-1 4-1z" />
        </g>
        <path fill="#fff0cc" opacity=".45" d="M459 120l54-4 64 3zM644 107l36-2 82 4zM612 126l61-3 40 2zM471 91l24-2 45 3z" />
        <path fill="#bb8887" opacity=".7" d="M300 156l133-38 44 14 39-9 23 10 16-2 42 17 29-8 22-12 18 2 43-21 62 12 96-36 133 20v69H300z" />
        <path fill={paint('alps')} d="M0 120L278 85l65 12 29-15 35 15 34-18 17 9 10 12 23 9 10 10 13 1 43 26 19 1 29 12 56-23 17-2 24-19 25-8 37-34 25 14 10 11 22 5 26-18 14 2 61-30 23 11 17-4 41 22v89H0z" />
        <path fill="#ffdbb0" opacity=".82" d="M441 79l17 9 10 12 23 9 10 10 13 1 43 26-46-17-24-16-16-4-14-13 3 10-13-8-4-10-12 13zM764 73l-15 26-11 4-11 13-27 4 27-13zM912 57l-26 27-11 2-18 17-15-2-26 7 31-23 14 2z" />
        <path fill="#133c68" opacity=".62" d="M441 79l-31 45 23-10 38 29-94-29zM764 73l25 14 10 11 22 5-34 18-3-14-15-12zM912 57l23 11 17-4 41 22-88 27-22-9z" />
        <path fill={paint('hills')} d="M0 85l186 40 147-21 52 13 58 22 36 4 28 11 58 7 34 9 78-19 44-5 72-26 33-1 67-28 45-1 62-23v119H0z" />
        <path fill={paint('lake')} d="M435 169h391v51H435z" />
        <g stroke="#ffedc1" opacity=".72">{ripples}</g>
        <path fill="#19516d" d="M284 129l112 7 116 25 79 12-106 4 67 5-87 14zM651 177l90-17 95-35 164-12v67z" />
        <path fill="#103c56" d={west + east} />
        <path fill="#0b2d49" d="M0 143l380 15 113 31 88 8-77 6 42 17H0zM1000 112l-142 40-94 32-89 8 73 4-69 11-27 13h348z" />
        <g fill="#091f38">
          {Array.from({ length: 42 }, (_, i) => {
            const x = i < 21 ? i * 9 + 279 : 1000 - (i - 21) * 9
            const scale = (0.55 + 0.44 * Math.cos(i * 3.77)) * (1.42 - (i % 21) * 0.055)
            return <use key={i} href={'#' + id + '-fir'} transform={`translate(${x} ${(i < 21 ? 198 : 164) + (i % 21) * 1.4 - 63 * scale}) scale(${scale})`} />
          })}
          <path d="M1000 151l-143 24-37 18-76 27h256zM0 126l369 56 72 8 51 20 24 10H0z" />
        </g>
      </svg>
    </div>
  )
})

export function Flight(): React.JSX.Element {
  return (
    <div className="flight" aria-hidden="true">
      <svg viewBox="0 0 420 150" fill="none">
        <path className="trail" d="M1 122C72 112 131 60 107 42C86 26 60 74 121 79C181 84 217 86 288 66" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="5 7" />
        <g className="plane">
          <path fill="#fffdf3" d="M258 39L413 5 303 62z" />
          <path fill="#91bbd4" d="M303 62L413 5 305 105z" />
          <path fill="#45678e" d="M319 71L305 105 344 81z" />
          <path fill="#def3fc" d="M413 5L363 102 319 71z" />
          <path fill="#fff" d="M413 5L319 71 363 102 329 71z" />
        </g>
      </svg>
    </div>
  )
}
