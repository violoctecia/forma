import { t } from "../language.ts";
import { btn } from "../ui/ui.ts";

// A single, quiet resident of the shared sidebar. All motion stays local.
export function perch(host: HTMLElement) {
  const bird = btn(null, t("Feed the bird"), null, "origami");
  bird.innerHTML = `<svg viewBox="0 0 128 76" aria-hidden="true">
 <defs>
  <linearGradient id="wing" x2=".6" y2="1"><stop stop-color="#d18957"/><stop offset="1" stop-color="#94462a"/></linearGradient>
  <linearGradient id="chest" x1=".8" x2=".3" y2="1"><stop stop-color="#fff3d5"/><stop offset="1" stop-color="#dba974"/></linearGradient>
 </defs>
 <g fill="none" stroke="#88624a" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
  <path d="m67 63 3 10 6 1m-6-1-4 1m-12-14-1 12-4 2m4-2 6 2"/>
 </g>
 <g class="tail">
  <path d="M44 48 5 60q1 5 4 6l33-5 8-8" fill="#603b2d"/>
  <path d="M43 49 4 55q0 4 3 6l32-5" fill="#ad653b"/>
  <path d="M7 58q18-2 28-5" stroke="#f8d398" fill="none" stroke-linecap="round"/>
 </g>
 <g class="bird-body">
  <path d="M26 55Q30 50 40 36T70 23Q94 27 87 48T58 67Q40 66 26 55Z" fill="url(#chest)"/>
  <path d="M28 55Q41 18 70 23L59 44Q49 61 28 55" fill="#ad5d35"/>
  <path d="M67 37q6 13 11 14l1-5 4 2 2-11" fill="#563229"/>
  <g class="bird-wing">
   <path d="M28 56Q43 27 60 34c12 5-1 19-12 22q-11 4-20 0Z" fill="url(#wing)"/>
   <path d="M25 56q14-3 26-13l8 3q-13 15-34 10" fill="#683e2b"/>
   <path d="M28 56q12-2 18-8m-6 7 10-6m-5-8 10 3" stroke="#f8d19d" stroke-width="2.4" stroke-linecap="round"/>
   <path d="m51 38 6 2" stroke="#f8d19d" stroke-width="2" stroke-linecap="round"/>
  </g>
  <g class="bird-head">
   <path d="M55 32Q54 14 70 11q16-3 20 17l-3 11-12 5-14-5Z" fill="#fae1b7"/>
   <path d="M89 27Q88 14 77 11q-8-3-13-5l2 4-8-1 3 4q-11 7-8 20l8 1Q58 18 85 21Z" fill="#bd643c"/>
   <path d="M91 26Q76 19 63 27q9 0 13 5l7-2 8 1" fill="#533125"/>
   <path d="m88 26 13 5-13 3Z" fill="#583a2a"/><path d="m89 30 12 1-13 3Z" fill="#c27b3c"/>
   <g class="bird-eye"><circle cx="80" cy="26" r="3.45" fill="#261c17"/><circle cx="81.1" cy="25" r="1.05" fill="white"/></g>
   <path d="M78 34q-4 6-8 2" stroke="#ad663c" stroke-width="2" stroke-linecap="round" fill="none"/>
   <circle cx="71" cy="33" r="3.2" fill="#683525"/>
  </g>
 </g>
 <g class="crumbs" fill="#c48041"><path d="m99 73 4-4 4 5h-9Z"/><circle cx="113" cy="72" r="2"/><circle cx="92" cy="73" r="1.7"/></g>
 <g class="thanks"><path d="M105 11C100 3 92 11 105 19c14-8 5-16 0-8Z" fill="#cf6645"/></g>
 </svg>`;
  bird.onclick = () => {
    if (bird.classList.contains("peck")) return;
    bird.classList.add("peck");
    setTimeout(() => bird.classList.remove("peck"), 1700);
  };
  host.append(bird);
}
