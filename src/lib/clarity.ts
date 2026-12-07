const scriptId = "clarity-analytics";
let started = false;

type Clarity = ((...args: unknown[]) => void) & { q?: unknown[][]; v?: string };
declare global {
  interface Window { clarity?: Clarity }
}

// 동의 절차 없이 방문 시 바로 Clarity를 불러온다. 본문은 layout의 data-clarity-mask로 가린다.
export function startClarity() {
  const projectId = process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID || "z45hin4a0v";
  if (started || !/^[a-z0-9]+$/i.test(projectId)) return;
  if (document.getElementById(scriptId)) {
    started = true;
    return;
  }
  window.clarity ??= (...args: unknown[]) => { (window.clarity!.q ??= []).push(args); };
  window.clarity("set", "environment", process.env.NODE_ENV);
  const script = document.createElement("script");
  script.id = scriptId;
  script.async = true;
  script.src = `https://www.clarity.ms/tag/${projectId}`;
  document.head.appendChild(script);
  started = true;
}
