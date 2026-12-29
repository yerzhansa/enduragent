import { html } from "./html.js";

export const STYLE = html`<style>
  :root {
    color-scheme: light;
    --page: #f4f4f1;
    --card: #ffffff;
    --ink: #191919;
    --quiet: #555555;
    --line: #d4d4cf;
    --easy: #338ced;
    --hard: #0e3d7e;
    --fails: #b3261e;
    --disputed: #7a4b00;
  }
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0;
    background: var(--page);
    color: var(--ink);
    font:
      16px/1.5 system-ui,
      sans-serif;
    overflow-wrap: break-word;
  }
  main {
    max-width: 1280px;
    margin: 0 auto;
    padding: 24px 16px 64px;
  }
  h1,
  h2,
  h3,
  h4,
  p,
  dl,
  dd,
  ol,
  ul {
    margin: 0;
    padding: 0;
  }
  h1 {
    font-size: 28px;
    line-height: 1.25;
  }
  h2 {
    font-size: 22px;
    line-height: 1.3;
  }
  h3 {
    font-size: 16px;
    margin-bottom: 8px;
  }
  h4 {
    font-size: 15px;
    line-height: 1.4;
  }
  ol,
  ul {
    list-style: none;
  }
  a {
    color: #1757ac;
  }
  a:focus-visible,
  summary:focus-visible {
    outline: 3px solid #1757ac;
    outline-offset: 2px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  caption {
    text-align: left;
    font-weight: 600;
    padding-bottom: 8px;
  }
  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 6px 12px 6px 0;
    border-top: 1px solid var(--line);
  }
  tbody th,
  .week-list td {
    overflow-wrap: anywhere;
  }
  .card > table th:first-child {
    width: 40%;
  }
  thead th {
    border-top: 0;
    font-size: 14px;
    color: var(--quiet);
  }
  code {
    font-size: 13px;
    color: var(--quiet);
    overflow-wrap: anywhere;
  }
  summary {
    cursor: pointer;
  }
  .lead {
    max-width: 75ch;
    margin-top: 8px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 20px;
    margin-top: 24px;
  }
  .quiet {
    color: var(--quiet);
    font-size: 14px;
  }
  .unseen {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .terms {
    columns: 2;
    column-gap: 40px;
    font-size: 14px;
    margin-top: 12px;
  }
  .terms div {
    break-inside: avoid;
    margin-bottom: 10px;
  }
  .terms dt {
    font-weight: 600;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 24px;
    font-size: 14px;
    margin-top: 12px;
  }
  .legend .mark {
    flex: none;
    padding: 2px 6px;
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .swatch {
    width: 24px;
    height: 18px;
    flex: none;
  }
  .weeks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(54px, 1fr));
    gap: 16px 2px;
    margin: 16px 0 24px;
  }
  .week {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    font-size: 12px;
    line-height: 1.25;
  }
  .plot {
    height: 134px;
    width: 100%;
    padding-top: 18px;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    border-bottom: 1px solid var(--quiet);
  }
  .plot > * {
    flex: none;
  }
  .bar {
    width: 24px;
    display: flex;
    flex-direction: column;
  }
  .band {
    flex: none;
    min-height: 4px;
    border-top: 2px solid var(--card);
    forced-color-adjust: none;
    background-clip: padding-box;
  }
  .easy {
    background-color: var(--easy);
  }
  .moderate {
    background-image: repeating-linear-gradient(135deg, var(--hard) 0 3px, #ffffff 3px 6px);
  }
  .hard {
    background-color: var(--hard);
  }
  .estimated {
    background-image: radial-gradient(circle at 3px 3px, var(--quiet) 1.6px, #ffffff 1.8px);
    background-size: 6px 6px;
  }
  .moderate,
  .estimated {
    box-shadow: inset 0 0 0 1.5px var(--quiet);
  }
  .number {
    font-size: 14px;
    font-weight: 600;
    margin: 4px 0;
  }
  .mark {
    display: block;
    padding: 2px 1px;
    border: 1.5px solid transparent;
    border-radius: 4px;
  }
  .copy {
    background: var(--ink);
    border-color: var(--ink);
    color: #ffffff;
    font-weight: 600;
  }
  .repeat {
    border-color: var(--ink);
    font-weight: 600;
  }
  .unchecked {
    border: 1.5px dotted var(--ink);
  }
  .kind {
    color: var(--quiet);
  }
  .event {
    border: 3px double var(--ink);
    margin-top: 4px;
  }
  .headline {
    font-size: 18px;
    margin-top: 12px;
  }
  .columns {
    display: grid;
    grid-template: "weeks judged" auto "open judged" 1fr / minmax(0, 11fr) minmax(0, 10fr);
    gap: 32px;
  }
  .judged {
    grid-area: judged;
  }
  .open {
    grid-area: open;
  }
  .week-list {
    grid-area: weeks;
    font-size: 14px;
  }
  .week-list tbody th {
    font-weight: 600;
    white-space: nowrap;
  }
  .judged > * + * {
    margin-top: 20px;
  }
  .result {
    border-left: 5px solid var(--quiet);
    padding: 2px 0 2px 12px;
  }
  .result + .result {
    margin-top: 14px;
  }
  .result ul {
    font-size: 14px;
    margin-top: 4px;
  }
  .result li + li {
    margin-top: 4px;
  }
  .result details {
    font-size: 14px;
    margin-top: 4px;
  }
  .reason {
    font-size: 14px;
    margin-top: 6px;
  }
  .card > h3 {
    margin: 20px 0 8px;
  }
  .fails {
    border-left-color: var(--fails);
  }
  .disputed {
    border-left: 5px dashed var(--disputed);
  }
  .unmeasured {
    border-left: 5px dotted var(--quiet);
  }
  .word {
    font-weight: 700;
  }
  .fails .word {
    color: var(--fails);
  }
  .disputed .word {
    color: var(--disputed);
  }
  .tag {
    font-size: 12px;
    border: 1px solid var(--quiet);
    border-radius: 4px;
    padding: 0 5px;
    white-space: nowrap;
  }
  @media (max-width: 860px) {
    .columns {
      grid-template: "weeks" "judged" "open" / minmax(0, 1fr);
      gap: 24px;
    }
    .terms {
      columns: 1;
    }
    .card {
      padding: 16px 10px;
    }
  }
</style>`;
