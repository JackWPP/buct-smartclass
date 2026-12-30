import React from 'react'
import reader from './reader.svg'

export function Stroke({ className = '' }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 72 11"
      preserveAspectRatio="none"
      className={'stroke ' + className}
    >
      <path pathLength="1" d="M3 7 C15 4 27 5 38 4 Q55 2 69 6" />
    </svg>
  )
}
export function Spark() {
  return (
    <svg className="spark" aria-hidden="true" viewBox="0 0 40 38">
      <path d="M6 16 8 4M17 20 27 8M23 29 36 25" />
    </svg>
  )
}
function Pen({ box = '0 0 100 100', cls = '', w = 3.5, children }) {
  return (
    <svg
      role="presentation"
      aria-hidden="true"
      className={'pen ' + cls}
      viewBox={box}
      fill="none"
      stroke="currentColor"
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}
export function Mark() {
  return <img className="mark" src={reader} alt="" width="48" height="48" />
}
export function Portrait() {
  return (
    <Pen box="0 0 54 54" cls="portrait" w={2.2}>
      <circle cx="27" cy="27" r="26.2" className="paper" stroke="var(--line)" strokeWidth="1.3" />
      <path d="M12 45Q15 40 21 39L22 35Q16 34 15 27C10 27 11 20 15 22Q15 11 27 11C40 11 38 23 39 25L42 28 39 29C39 35 35 38 32 37L32 40Q39 41 41 47" />
      <path
        d="M15 21C11 20 12 13 16 13 15 8 20 7 23 9 26 5 31 7 32 9 39 7 40 14 38 16Q32 18 28 14 25 18 19 19L18 24Z"
        fill="currentColor"
      />
      <path d="M32 24H35M31 32Q33 33 35 31M21 39Q26 46 32 40M28 12 31 8" strokeWidth="1.7" />
      <path d="M18 43 22 47M34 44 32 48" className="green" strokeWidth="3.4" />
    </Pen>
  )
}
export function Grove() {
  return (
    <Pen cls="grove" box="0 0 248 210" w={3.1}>
      <g className="sun">
        <path
          d="M203 26C204 14 220 15 221 25Q223 35 212 35C205 36 201 30 203 26ZM211 9 211 3M223 12 228 7M231 24 238 22M226 37 231 42M215 43 216 49M202 40 197 45M195 31 188 32M198 17 192 12"
          strokeWidth="2.8"
        />
      </g>
      <g className="canopy">
        <path
          d="M105 105C95 103 91 108 82 104 73 100 71 105 59 102Q49 100 43 95C31 94 21 82 23 70 17 54 31 50 34 41 41 33 46 39 56 30 64 21 78 26 87 18 94 14 104 17 112 14 120 10 130 15 140 15 151 16 157 25 168 26 177 28 176 37 184 42 193 48 190 55 196 62 203 73 198 81 197 85"
          className="green"
          strokeWidth="4.25"
        />
        <path
          d="M182 100C173 106 163 102 155 104Q143 109 135 104"
          className="green"
          strokeWidth="4.25"
        />
        <path className="leaf green" d="M200 102Q210 101 216 93Q218 105 201 107Z" strokeWidth="2.8" />
      </g>
      <path
        d="M117 169Q119 150 118 135C118 120 118 114 115 105Q110 96 92 86L84 78Q101 88 116 92L117 69Q120 64 124 69L126 92Q139 87 157 71 149 86 128 101C126 110 129 120 129 132Q128 157 138 170L154 176M137 170 133 163M136 168 154 162M126 160 127 171M122 90 122 76"
        className="paper"
      />
      <path strokeWidth="2.1" d="M91 85 84 83M106 91 100 77M142 83 145 75M98 80 98 74" />
      <g className="reader">
        <path
          d="M93 134Q87 129 87 121T99 110Q113 108 114 121C115 129 109 133 106 135L108 140 95 142Z"
          className="paper"
        />
        <path
          d="M88 121Q81 116 87 112 85 106 94 107 100 99 106 106 115 104 115 113 123 119 114 125 108 133 103 127L101 119 95 120 96 116Z"
          fill="currentColor"
        />
        <path
          d="M89 123 86 127 90 128M95 125 96 125M102 123Q106 119 106 125L103 127"
          strokeWidth="2.1"
        />
        <path className="paper" d="M95 137Q108 131 111 138L122 159 118 170 93 169Q89 162 88 151Z" />
        <path
          d="M88 159C77 151 68 149 65 154L47 176Q41 182 49 185L58 180 80 165C91 181 107 180 115 170"
          className="paper"
        />
        <path
          d="M104 167 84 155Q78 153 73 159L57 181 67 183 83 168Q98 181 114 172"
          fill="currentColor"
        />
        <path
          d="M66 181Q62 187 50 186Q47 181 53 179L60 177ZM50 174 45 168Q39 167 39 172L43 181 50 182"
          className="paper"
        />
        <path d="M64 135 78 140 92 133 96 149 80 155 67 151Z" className="paper" />
        <path d="M78 140 81 154M101 143 100 152 91 150 90 155Q107 166 111 150" />
        <path d="M95 150Q88 143 86 150 84 155 92 155" className="paper" />
      </g>
      <path className="green" strokeWidth="3.2" d="M77 120 72 115M73 128 65 126M82 113 82 109" />
      <path
        strokeWidth="2.6"
        d="M5 181Q19 178 38 180M75 181C85 179 92 184 107 181S140 177 151 179Q177 176 201 180L235 178M30 177 25 168M33 175 35 165M158 174 158 167M163 173 169 166M200 177Q197 164 202 142M201 162Q188 151 186 155Q188 162 201 164M201 156Q208 143 215 148Q211 154 201 156"
      />
      <path d="M201 133C194 123 184 134 193 139 187 148 200 150 203 142Q214 146 211 135 215 124 201 133Z" />
      <path className="green" d="M201 138 202 138" strokeWidth="5" />
      <path
        strokeWidth="2.1"
        d="M12 188 27 188M100 191Q114 189 123 190M162 186 181 185M151 194 159 194M216 132Q220 134 222 129"
      />
    </Pen>
  )
}
export function StatArt({ i }) {
  const signs = [
    <g key="stack">
      <path d="M20 59Q11 62 14 72T25 84L79 78Q75 69 80 59Z" className="paper" />
      <path d="M76 71 31 75M29 69 42 68" strokeWidth="2.2" />
      <path d="M25 42 81 46Q93 49 87 61L83 65 23 60Q29 49 25 42Z" className="paper" />
      <path d="M29 54 60 56" strokeWidth="2" />
      <path d="M18 32Q15 36 18 42L23 46 77 37Q72 31 73 21L24 27Q20 27 18 32Z" className="paper" />
      <path d="M66 30 33 35" strokeWidth="2.5" />
      <path className="greenFill" d="M42 33 44 52 50 46 55 49 53 31Z" strokeWidth="1" />
      <path className="green" d="M13 21 8 16M23 16 23 7M33 19 37 13" />
    </g>,
    <g key="clock">
      <path d="M48 22 48 14 42 14 41 8 60 8 61 14 54 15 54 21M72 27 78 20 85 26 79 33M22 31 14 25" />
      <path d="M50 21C70 20 86 37 85 55 85 75 70 89 50 89 31 89 13 76 14 54 13 35 29 21 50 21Z" />
      <path
        d="M22 45C26 33 40 28 52 29M49 33 50 37M50 74 50 79M24 56 28 55M71 55 75 54"
        strokeWidth="2.8"
      />
      <path d="M49 56 61 38M49 56 35 48" className="green" strokeWidth="5.3" />
      <path d="M49 56 50 56" strokeWidth="7" />
      <path d="M9 70 4 73M16 80 11 85M85 10 89 6M91 18 97 18" strokeWidth="2.7" />
    </g>,
    <g key="flag">
      <path d="M7 82Q21 60 30 47L41 58 59 32 87 80 65 79 36 81 7 82ZM41 59 34 70M44 54 52 58 59 51 68 56 71 52M23 68 18 76M59 33 56 6" />
      <path className="greenFill" d="M57 9Q64 5 72 10T91 10Q82 27 59 23Z" strokeWidth="2.1" />
      <path strokeWidth="2.8" d="M22 37 17 32M33 33 32 21M43 29 46 23M76 70 74 67M80 79 77 74" />
    </g>,
    <g key="notebook">
      <path d="M18 27 68 18 75 77 23 85Q17 86 17 81L12 33Q11 29 18 27Z" className="paper" />
      <path
        d="M22 27 26 80M10 40 20 38M11 52 21 51M12 65 22 63M13 77 23 75M33 40 55 37M34 49 49 47M36 59 44 58"
        strokeWidth="2.7"
      />
      <path d="M79 15 88 22 59 63 47 68 49 55Z" className="paper" />
      <path d="M77 18 83 10Q87 7 92 13L93 16 87 25Z" className="greenFill" />
      <path d="M50 55 58 62M55 55 79 25" strokeWidth="2.5" />
      <path d="M15 14 12 9M24 13 24 5M33 15 37 9" className="green" />
    </g>,
  ]
  return (
    <Pen w={3.65} cls={'sign sign' + i}>
      {signs[i]}
    </Pen>
  )
}
export function Art({ c }) {
  const subject = [
    <g key="chem">
      <path d="M23 10 41 9M26 11 26 25 11 48Q7 55 17 55L49 54Q56 54 52 47L38 25 38 11M20 37Q24 34 31 37T45 36M26 18 30 18M26 23 31 23M22 44 24 44M32 49 33 49M38 42 39 42" />
      <path className="green" d="M15 20 10 17M19 12 17 7M48 22 53 17" />
    </g>,
    <g key="dice">
      <path d="M8 20 28 8 54 17 55 43 33 56 10 46ZM8 20 33 30 54 17M33 30 33 56" />
      <path
        strokeWidth="4.3"
        d="M18 30 19 30M25 44 26 44M40 34 41 33M48 28 49 27M40 43 41 42M48 38 49 37"
      />
      <path className="green" strokeWidth="5.6" d="M30 19 32 19" />
    </g>,
    <g key="factory">
      <path d="M7 54 9 29 24 20 25 30 39 20 41 31 55 30 56 54ZM44 30 45 12 51 12 53 29M16 39 21 39 21 45 16 45ZM29 39 34 39 34 45 29 45ZM42 39 47 39 47 45 42 45Z" />
      <path className="green" d="M46 6Q41 3 36 7T25 7" />
    </g>,
    <g key="ruler">
      <path d="M9 55 10 10 56 55ZM20 45 20 32 33 45ZM11 23 15 23M11 33 14 33M11 42 15 42M32 30 48 10 54 15 38 36M45 15 50 20" />
      <path className="green" d="M31 9 30 15M20 9 24 16" />
    </g>,
    <g key="atom">
      <ellipse cx="32" cy="32" rx="27" ry="10" transform="rotate(11 32 32)" />
      <ellipse cx="32" cy="32" rx="27" ry="10" transform="rotate(70 32 32)" />
      <ellipse cx="32" cy="32" rx="27" ry="10" transform="rotate(-48 32 32)" />
      <path className="green" strokeWidth="7" d="M31 32 33 32" />
    </g>,
    <g key="art">
      <path d="M7 22 30 7 57 20ZM13 26 51 26M14 49 52 49M9 55 56 55M17 27 17 47M24 28 23 47M30 27 30 47M36 26 36 47M43 27 43 47M49 26 49 47" />
      <path className="green" d="M25 16 37 16" />
    </g>,
    <g key="bio">
      <path d="M14 6C14 25 47 17 47 36S20 45 20 59M39 5C42 19 12 21 14 37S45 47 44 58M19 12 36 11M16 31 44 30M15 37 46 36M18 43 43 42M24 54 42 54" />
      <path className="green" d="M22 24 36 24M49 19 53 14" />
    </g>,
    <g key="atoms">
      <path d="M9 20 33 8 55 17 55 44 32 56 10 46ZM9 20 33 30 55 17M33 30 32 56M33 8 33 17M10 46 20 40M55 44 46 39" />
      <circle className="greenFill" cx="32" cy="31" r="5" />
    </g>,
    <g key="code">
      <path d="M7 13 55 12 57 47 7 48ZM33 48 33 56M22 56 44 56M25 24 17 31 24 36M40 24 48 30 41 36" />
      <path className="green" d="M35 21 30 39" />
    </g>,
  ]
  return (
    <Pen cls="art" box="0 0 64 64" w={2.8}>
      {subject[c.art]}
    </Pen>
  )
}
