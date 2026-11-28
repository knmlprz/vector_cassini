import type { Metadata } from "next";
import Limitations from "@/components/Limitations";

export const metadata: Metadata = {
  title: "Limitations & Future Scaling · V.E.C.T.O.R. Maritime",
  description: "What runs in the demo, what is pilot-ready, what is on the roadmap, and what the system cannot do.",
};

export default function Page() {
  return <Limitations />;
}
