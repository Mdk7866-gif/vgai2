import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SITE_NAME } from "@/lib/site";

const title = "Script-to-Scene Workflow";
const description = "Learn how to turn a video script into editable scenes, keep characters consistent, generate images and animations, and export the assets from vgAI2.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/how-it-works" },
  openGraph: { type: "website", siteName: SITE_NAME, url: "/how-it-works", title: `${title} | ${SITE_NAME}`, description },
  twitter: { card: "summary_large_image", title: `${title} | ${SITE_NAME}`, description },
};

const steps = [
  {
    title: "Start with the narration",
    body: "Paste a finished script into a project, or draft one in Generate Scripts. Before splitting it, choose a style template and attach any recurring characters. For a vertical Short or Reel, start with a portrait style so the generated assets match your format.",
  },
  {
    title: "Split the script into editable scenes",
    body: "Automatic splitting turns the narration into a scene list with image prompts, animation prompts, and video metadata. Manual splitting lets you copy the full prompt to an external chatbot and paste its JSON reply back into vgAI2. Review the scene text and prompts before making images. Splitting again replaces the existing scene batch and its generated media.",
  },
  {
    title: "Keep the same characters and visual style",
    body: "Use the AI Editor to create a character sheet for a recurring person or a style template for the whole project. A character sheet gives the image model a visual reference; a style template guides the overall look and motion. For example, in an illustrated explainer, reuse the presenter’s sheet across scenes and put changes in setting and framing in each scene’s own prompt.",
  },
  {
    title: "Generate media and export the assets",
    body: "Generate scene images individually or in a batch, or upload your own. Once a scene has an image, you can animate it. Download the scene images, clips, and thumbnail when ready. vgAI2 prepares the assets; you assemble the final video, voiceover, and edits in your video editor.",
  },
];

export default function HowItWorksPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-12">
      <header className="rounded-3xl border border-slate-200 bg-white p-7 dark:border-border dark:bg-surface sm:p-10">
        <p className="eyebrow">vgAI2 workflow guide</p>
        <h1 className="mt-3 max-w-3xl text-balance text-4xl font-semibold tracking-tight text-slate-950 dark:text-white">How to turn a video script into scenes</h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-slate-600 dark:text-slate-300">Go from narration to a scene plan, then create the images and animations you need for an explainer, documentary, or short-form video.</p>
      </header>
      <section aria-labelledby="workflow-steps" className="space-y-4">
        <h2 id="workflow-steps" className="text-2xl font-semibold text-slate-950 dark:text-white">From script to downloadable assets</h2>
        <ol className="grid gap-4 sm:grid-cols-2">
          {steps.map(({ title, body }, index) => (
            <li key={title} className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-border dark:bg-surface">
              <span className="eyebrow">Step {index + 1}</span>
              <h3 className="mt-2 text-lg font-semibold text-slate-900 dark:text-white">{title}</h3>
              <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-300">{body}</p>
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="before-you-start" className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-border dark:bg-surface">
        <h2 id="before-you-start" className="text-xl font-semibold text-slate-900 dark:text-white">Before you start</h2>
        <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-300">Creating a project does not spend credits. Paid generation shows its cost before you start. You can start with one scene to check the style and pacing before generating the rest.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/" className="studio-primary">Open vgAI2 <ArrowRight className="size-4" /></Link>
          <Link href="/pricing" className="studio-secondary">See how credits work</Link>
        </div>
      </section>
    </div>
  );
}
