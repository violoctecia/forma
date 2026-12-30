import { t } from "./language.ts";
import type { TurnInfo } from "./types.ts";

// Sample answers have their own provenance. The composer can change independently.
const opus: TurnInfo = { agent: "Claude", model: "Claude Opus 4.6", effort: t("High") };
const sonnet: TurnInfo = {
  agent: "Claude",
  model: "Claude Sonnet 4.6",
  effort: t("Medium"),
};
const gpt: TurnInfo = { agent: "Codex", model: "GPT-5.4", effort: t("Medium") };
type Sample = [
  id: string,
  title: string,
  project: string,
  info: TurnInfo,
  question: string,
  answer: string,
];
export const samples: Sample[] = [
  [
    "brand",
    t("Origami identity"),
    t("Origami"),
    opus,
    t("Draw a few icon options for Origami. I want something simple and recognizable."),
    t(
      "Here are four options. Each has its own silhouette, so the bird is easy to recognize even as a tiny icon.",
    ),
  ],
  [
    "visits",
    t("Visit statistics"),
    t("Origami"),
    gpt,
    t("How did the traffic change over the last week? Show it by day."),
    t("There were 12,486 visits this week. That is 18.4% more than in the previous seven days."),
  ],
  [
    "paper",
    t("Paper sets"),
    t("Origami"),
    { ...gpt, effort: t("Low") },
    t("What should we call the two options?"),
    t(
      "“Morning Mist” and “Red Maple”. In the shop I would show both of them on a white background.",
    ),
  ],
  [
    "order",
    t("Order form"),
    t("Origami"),
    sonnet,
    t("What should we check before launch?"),
    t(
      "First the required fields and one test order. Then the delivery, the total and the email.",
    ),
  ],
  [
    "delivery",
    t("Delivery costs"),
    t("Origami"),
    gpt,
    t("How do we compare the costs?"),
    t(
      "I suggest looking at the cost of one parcel and, separately, the cost of an order that arrived.",
    ),
  ],
  [
    "ui",
    t("New start screen"),
    "Orbit",
    sonnet,
    t("What goes on the main screen?"),
    t("The plan for today, the calendar and the latest notes. The rest stays in the menu."),
  ],
  [
    "api",
    t("API documentation"),
    "Orbit",
    gpt,
    t("Where do we start?"),
    t("With a short walkthrough from signing in to the first response."),
  ],
  [
    "db",
    t("Database comparison"),
    t("Infrastructure"),
    { ...gpt, effort: t("High") },
    t("How do we compare two databases?"),
    t(
      "With the same queries, measure the time to the first row, the throughput and the memory use.",
    ),
  ],
  [
    "deploy",
    t("Build and deploy"),
    t("Infrastructure"),
    opus,
    t("What can be faster?"),
    t(
      "Let's look at how long dependencies take to install and compare a build with a cold cache and a warm one.",
    ),
  ],
];
