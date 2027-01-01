import type { ActivityKind, WorkshopEvent } from "@obradoiro/protocol";
import type { Hub } from "./hub.ts";

/**
 * A company that is not real, for trying the office without any agents. It goes through the hub
 * like any other, so reviewing its work is the same as reviewing yours.
 */

interface Job {
  name: string;
  role: string;
  model: string;
  /** Seconds after the prompt. */
  startsAt: number;
  brief: string;
  /** What it sets out to do. It gets ticked off along the way. */
  plan?: string[];
  steps: [seconds: number, kind: ActivityKind, label: string, detail?: string][];
  outcome?: "success" | "failure";
  report: string;
  /** What comes back when you ask for changes. */
  revision: string;
}

interface Project {
  prompt: string;
  jobs: Job[];
}

const OFFICE = "demo";
const CEO = "demo-ceo";
const BETWEEN_PROJECTS = 20;

const PROJECTS: Project[] = [
  {
    prompt:
      "People leave at the payment step. Find out why, fix it, and get the new checkout ready to ship.",
    jobs: [
      {
        name: "Find where people leave",
        role: "Analyst",
        model: "haiku",
        startsAt: 2,
        brief:
          "Use the export in data/funnel.csv. Tell me at which step of the checkout we lose the most people, and since when.",
        steps: [
          [4, "read", "Reading data/funnel.csv"],
          [5, "run", "Running python funnel.py", "python funnel.py --by-week data/funnel.csv"],
          [2, "say", "The drop is at the payment step. Now, since when?"],
          [4, "think", "Comparing weeks"],
        ],
        report: `We lose them **on the payment form**, not before.

| Step | People who go on |
| --- | --- |
| Cart | 91% |
| Address | 88% |
| Payment | **54%** |

It started on March 3rd, the day the form was split into three pages.`,
        revision: `Checked again with your notes. It is the same on phones and on computers, but phones are worse: only **46%** go on from the payment form.`,
      },
      {
        name: "Map the current checkout",
        role: "Explorer",
        model: "haiku",
        startsAt: 4,
        brief:
          "Read the checkout from the cart to the receipt. Write down every step, every request, and where it can fail.",
        steps: [
          [5, "search", "Searching for checkout routes"],
          [4, "read", "Reading checkout/steps.ts"],
          [6, "read", "Reading api/payments.ts"],
          [2, "say", "A declined card is tried three times before anybody hears about it."],
          [5, "think", "Putting the map together"],
        ],
        report: `Five steps and nine requests. Three things can go wrong:

1. \`api/payments.ts\` retries a declined card **three times** before saying anything.
2. Going back from the third page empties the form.
3. The receipt is sent before the payment is confirmed.`,
        revision: `Added what you asked for. The second point is the one people notice: going back empties the form in every browser.`,
      },
      {
        name: "Check the payment provider docs",
        role: "Researcher",
        model: "haiku",
        startsAt: 7,
        brief: "Has the way of signing webhooks changed? Do we have to do anything before June?",
        steps: [
          [6, "web", "Reading the webhook guide", "https://docs.example.com/webhooks/signatures"],
          [2, "say", "The new signature is behind a login. I will look in the changelog."],
          [6, "web", "Reading the changelog", "https://docs.example.com/changelog"],
        ],
        outcome: "failure",
        report: `I could not finish. The guide says version 2 of the signature arrives in June, but the details are behind a login I do not have.

Somebody with an account has to open the migration page.`,
        revision: `Tried again and it is still behind the login. What I can confirm from the public changelog: version 1 keeps working until the end of the year.`,
      },
      {
        name: "Rebuild the payment form",
        role: "Engineer",
        model: "sonnet",
        startsAt: 12,
        brief:
          "Put the payment form back on a single page. Keep what people have typed when they go back. Do not change the public API.",
        plan: [
          "Read the form as it is now",
          "Put its three pages together",
          "Keep what people type when they go back",
          "Pass all the tests",
        ],
        steps: [
          [5, "read", "Reading PaymentForm.tsx", "src/checkout/PaymentForm.tsx"],
          [8, "write", "Writing PaymentForm.tsx", "src/checkout/PaymentForm.tsx"],
          [2, "say", "The form fits on one page. Next, keeping what people type."],
          [6, "write", "Writing useDraft.ts", "src/checkout/useDraft.ts"],
          [5, "run", "Running npm test", "npm test -- --changed"],
          [4, "write", "Fixing a test", "src/checkout/PaymentForm.test.tsx"],
        ],
        report: `The form is a single page again.

- What you type survives going back and reloading.
- A declined card says so **at once**, with the reason.
- The public API is the same. All 212 tests pass.

Changed files: \`PaymentForm.tsx\`, \`useDraft.ts\`, \`api/payments.ts\`.`,
        revision: `Done with your changes. All 214 tests pass, two of them new.`,
      },
      {
        name: "Write end-to-end tests",
        role: "Tester",
        model: "sonnet",
        startsAt: 16,
        brief:
          "Cover paying with a good card, with a declined one, and going back halfway through.",
        plan: ["Read the old tests", "Write the three cases", "Run them ten times"],
        steps: [
          [6, "read", "Reading the old tests"],
          [9, "write", "Writing checkout.spec.ts", "e2e/checkout.spec.ts"],
          [9, "run", "Running the browser tests", "npx playwright test checkout --repeat-each=10"],
        ],
        report: `Three new tests, and they pass ten times in a row:

- Paying with a good card
- Paying with a declined card
- Going back halfway through`,
        revision: `Added the case you mentioned. Four tests now, all passing.`,
      },
      {
        name: "Review the new form",
        role: "Reviewer",
        model: "opus",
        startsAt: 30,
        brief:
          "Read the new payment form as if you had not written it. Look for anything that breaks.",
        steps: [
          [6, "read", "Reading the changes"],
          [7, "think", "Looking for trouble"],
          [2, "say", "It looks right. How does it sound?"],
          [5, "run", "Trying it with a screen reader"],
        ],
        report: `Ready to ship, with one thing to fix first: the error for a declined card is not read out loud by screen readers. It needs \`role="alert"\`.`,
        revision: `Fixed it and tried it again: the error is read out loud now.`,
      },
    ],
  },
  {
    prompt: "The shop feels slow and old on a phone. Make it feel new without breaking anything.",
    jobs: [
      {
        name: "Try the shop on a phone",
        role: "Explorer",
        model: "haiku",
        startsAt: 2,
        brief: "Go through the shop on a small screen and note everything that is hard to use.",
        steps: [
          [5, "run", "Opening the shop at 390 px"],
          [6, "think", "Taking notes"],
        ],
        report: `What gets in the way, worst first:

1. The menu covers the search box.
2. Photos take four seconds to show up.
3. The *Add to cart* button is below the fold.`,
        revision: `Went through it again on a slower phone. The order is the same, and the photos take seven seconds.`,
      },
      {
        name: "Make the photos load faster",
        role: "Engineer",
        model: "sonnet",
        startsAt: 6,
        brief: "Product photos have to show up in under a second on a phone.",
        steps: [
          [5, "search", "Searching for image tags"],
          [2, "say", "Every photo comes in the size of a poster."],
          [7, "write", "Writing Photo.tsx", "src/product/Photo.tsx"],
          [7, "run", "Measuring the product page"],
        ],
        report: `Photos show up in **0.7 s**, down from 4.1 s.

They are served in the size of the screen, and the first one is no longer lazy.`,
        revision: `Changed as you asked. It stays at 0.7 s.`,
      },
      {
        name: "Draw a new menu",
        role: "Designer",
        model: "opus",
        startsAt: 9,
        brief: "A menu for small screens that leaves the search box alone.",
        steps: [
          [6, "think", "Sketching"],
          [9, "write", "Writing Menu.tsx"],
          [6, "run", "Checking contrast"],
        ],
        report: `The menu opens from the bottom, where the thumb is, and the search box is always in sight.`,
        revision: `Moved things around as you said. The search box is still in sight.`,
      },
      {
        name: "Look for anything broken",
        role: "Tester",
        model: "sonnet",
        startsAt: 24,
        brief: "Run everything and compare screenshots with the ones from last week.",
        steps: [
          [9, "run", "Running the browser tests"],
          [7, "read", "Comparing screenshots"],
        ],
        report: `Nothing broken. 38 screenshots compared, and the only differences are the ones we wanted.`,
        revision: `Ran it again after the last changes: still nothing broken.`,
      },
    ],
  },
];

const ANSWER = `Understood. This company is made up, so nothing will come of it. With your own agents, what you say goes to the one that runs the office, and its answer comes back here.`;

/** Whatever you ask for, somebody in the demo pretends to do it. */
const yourJob = (text: string): Job => ({
  name: text.trim().split("\n")[0]?.slice(0, 80) || "Something for you",
  role: "Hired by you",
  model: "sonnet",
  startsAt: 0,
  brief: text,
  plan: ["Understand what you want", "Do it", "Check that it works"],
  steps: [
    [4, "think", "Reading what you asked for"],
    [3, "say", "I know where to start."],
    [7, "write", "Pretending to do it"],
    [5, "run", "Pretending to check it"],
  ],
  report: `This company is made up, so I only pretended to work. With your own agents, this is where you would read what came out of it:

> ${text.trim().split("\n").join("\n> ")}`,
  revision: "I pretended again, this time with your notes in mind.",
});

export interface DemoOptions {
  /** 2 plays it twice as fast. */
  speed?: number;
}

/** Opens the demo company and keeps it busy until the returned function is called. */
export function playDemo(hub: Hub, { speed = 1 }: DemoOptions = {}): () => void {
  const over = new AbortController();
  const { signal } = over;
  const tell = (event: WorkshopEvent) => {
    if (!signal.aborted) hub.publish(event);
  };
  const wait = (seconds: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, (seconds * 1000) / speed);
      signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    });
  /** What is needed to call people back, by agent id. */
  const jobs = new Map<string, { job: Job; round: number }>();
  /** How many you have hired. */
  let hires = 0;
  const isGone = (agentId: string) => hub.state.agents[agentId]?.status === "dismissed";

  const handIn = async (agentId: string): Promise<void> => {
    const assignment = jobs.get(agentId);
    if (!assignment) return;
    const { job } = assignment;
    assignment.round += 1;
    const decision = await hub.handIn(
      OFFICE,
      {
        id: `${agentId}-${assignment.round}`,
        agentId,
        outcome: job.outcome ?? "success",
        summary: assignment.round === 1 ? job.report : job.revision,
      },
      { signal },
    );
    if (decision?.verdict === "changes_requested") await redo(agentId);
  };

  const redo = async (agentId: string): Promise<void> => {
    tell(busy(agentId, "read", "Reading your notes"));
    await wait(6);
    tell(busy(agentId, "write", "Making the changes"));
    await wait(10);
    await handIn(agentId);
  };

  const doJob = async (agentId: string, job: Job): Promise<void> => {
    if (job.startsAt) await wait(job.startsAt);
    const { name, role, model, brief } = job;
    jobs.set(agentId, { job, round: 0 });
    tell({
      type: "agent.hired",
      officeId: OFFICE,
      agent: { id: agentId, name, role, model, brief },
    });
    const { plan = [], steps } = job;
    for (const [i, [seconds, kind, label, detail]] of steps.entries()) {
      if (isGone(agentId)) return;
      const current = Math.floor((i / steps.length) * plan.length);
      tell(planned(agentId, plan, current));
      await wait(1);
      tell(busy(agentId, kind, label, detail));
      await wait(seconds);
    }
    tell(planned(agentId, plan, plan.length));
    await handIn(agentId);
  };

  const run = async (): Promise<void> => {
    tell({ type: "office.closed", officeId: OFFICE });
    tell({
      type: "office.opened",
      office: { id: OFFICE, title: "The corner shop", source: "demo", project: "corner-shop" },
      ceo: { id: CEO, model: "opus" },
    });
    for (let turn = 0; !signal.aborted; turn++) {
      const project = PROJECTS[turn % PROJECTS.length];
      if (!project) return;
      await wait(3);
      tell({ type: "ceo.prompted", officeId: OFFICE, text: project.prompt });
      await Promise.all(project.jobs.map((job, i) => doJob(`demo-${turn}-${i}`, job)));
      tell({ type: "agent.status", officeId: OFFICE, agentId: CEO, status: "idle" });
      await wait(BETWEEN_PROJECTS);
      // Nobody has to be busy for an empty room.
      while (hub.viewers === 0) await wait(1);
    }
  };

  hub.addControls("demo", {
    // Notes for somebody who is no longer waiting: the CEO calls them back.
    notes: async ({ agent: { id, name } }) => {
      setTimeout(() => {
        if (isGone(id)) return;
        tell({ type: "agent.hired", officeId: OFFICE, agent: { id, name } });
        void redo(id);
      }, 2000 / speed);
      return "ceo";
    },
    stop: async () => {},
    tell: async ({ agent: { status } }) => {
      setTimeout(() => {
        tell({ type: "ceo.answered", officeId: OFFICE, text: ANSWER });
        if (status !== "idle") return;
        tell({ type: "agent.status", officeId: OFFICE, agentId: CEO, status });
      }, 2500 / speed);
    },
    hire: async ({ text }) => {
      const agentId = `demo-yours-${++hires}`;
      void doJob(agentId, yourJob(text));
      return agentId;
    },
  });

  void run();
  return () => over.abort();
}

const busy = (
  agentId: string,
  kind: ActivityKind,
  label: string,
  detail?: string,
): WorkshopEvent => ({
  type: "agent.activity",
  officeId: OFFICE,
  agentId,
  activity: { kind, label, detail },
});

/** A plan of which everything before one point is done. */
const planned = (agentId: string, plan: string[], current: number): WorkshopEvent => ({
  type: "agent.planned",
  officeId: OFFICE,
  agentId,
  plan: plan.map((text, i) => ({
    text,
    status: i < current ? "done" : i === current ? "active" : "pending",
  })),
});
