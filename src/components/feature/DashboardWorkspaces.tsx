import React from "react";
import { useNavigate } from "react-router-dom";
import {
  BriefcaseBusiness, Columns3, Database, FileText, Image, Inbox, Lightbulb,
  MailPlus, MailSearch, Megaphone, MessagesSquare, ShieldCheck,
  Sparkles, UserRound,
} from "lucide-react";

const linkStyle = "text-[#00713c]";
const actionStyle = "inline-flex min-h-[43px] items-center rounded-md bg-[#101511] px-4 text-white";
const ruleStyle = "border-t border-[#d8e5db]";
const panelStyle = "relative isolate flex min-w-0 flex-col overflow-hidden rounded-[17px] border border-[#d6e4d9] bg-white p-[22px] text-[15px] text-[#14251d] shadow-sm";

const Illustration = ({ mail = false }: { mail?: boolean }) => {
  const TopIcon = mail ? MailPlus : Database;
  const MiddleIcon = mail ? Image : UserRound;
  const Badge = mail ? MessagesSquare : ShieldCheck;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute right-0 top-0 -z-10 h-[180px] w-[155px] max-sm:hidden">
      <div className="absolute -right-2 -top-4 h-[135px] w-[160px] rounded-[55%] bg-[#eff7f0]" />
      <Sparkles className="absolute left-2 top-20 text-[#45845a]" size={14} />
      <div className="absolute right-8 top-12 h-[117px] w-[91px] rotate-[6deg] rounded-lg border border-[#86978b] bg-[#f4f8f4]" />
      <div className="absolute right-10 top-11 h-[117px] w-[91px] -rotate-2 rounded-lg border border-[#86978b] bg-white p-2">
        <div className="flex items-center gap-2 rounded bg-[#dcefdc] px-1 py-1 text-[#147b45]">
          <TopIcon size={13} /><span className="h-[2px] w-8 rounded bg-current" />
        </div>
        <div className="my-2 flex items-center gap-2 text-[#348758]">
          <MiddleIcon size={15} />
          <span className="grid gap-1"><span className="h-[3px] w-10 rounded bg-[#b8c3bb]" /><span className="h-[3px] w-8 rounded bg-[#d8dfda]" /></span>
        </div>
        {[56, 60, 47].map((width) => <div key={width} className="mb-[9px] h-[3px] rounded bg-[#d2dbd4]" style={{ width }} />)}
      </div>
      <div className="absolute bottom-2 right-6 grid h-10 w-10 place-items-center rounded-full border border-[#8d9c90] bg-white text-[#167840]"><Badge size={22} /></div>
    </div>
  );
};

const contactTasks = [
  { label: "Find missing emails", Icon: MailSearch },
  { label: "Verify existing emails", Icon: ShieldCheck },
  { label: "Enrich visible columns", Icon: Columns3 },
  { label: "Refresh job and employer", Icon: BriefcaseBusiness },
];
const communicationTasks = [
  { label: "Create a blueprint", Icon: FileText, route: "/main?tab=TestTemplate&create=blueprint" },
  { label: "Create a campaign", Icon: Megaphone, route: "/main?tab=Campaigns&create=campaign" },
  { label: "Generate emails", Icon: MailPlus, route: "/main?tab=Output" },
  { label: "Open mail", Icon: Inbox, route: "/main?tab=Mail&mailSubTab=Inbox" },
];

const TaskTiles = ({ tasks, onTask }: { tasks: typeof contactTasks; onTask?: (index: number) => void }) => (
  <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
    {tasks.map(({ label, Icon }, index) => {
      const className = "flex min-h-[50px] items-center gap-3 rounded-md border border-[#d6e4d9] px-3.5 py-2 text-left";
      const content = <><Icon aria-hidden="true" size={19} className="shrink-0 text-[#087942]" />{label}</>;
      return onTask
        ? <button key={label} type="button" className={`${className} hover:bg-[#eff7f0]`} onClick={() => onTask(index)}>{content}</button>
        : <div key={label} className={className}>{content}</div>;
    })}
  </div>
);

export default function DashboardWorkspaces() {
  const navigate = useNavigate();
  const openContacts = (action: "list" | "import") => {
    navigate(`/main?tab=DataCampaigns&subtab=List&contactsAction=${action}&t=${Date.now()}`);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className={panelStyle} aria-labelledby="dashboard-data-centre">
        <Illustration />
        <h2 id="dashboard-data-centre" className="text-[30px] font-bold leading-tight tracking-tight">Data centre</h2>
        <p className="mb-5 mt-3 leading-7 text-[#46574e] sm:pr-[134px]">
          Find and enrich contacts and organisations. Research funding, hiring or your own questions.
        </p>
        <div className={`flex flex-wrap items-center gap-4 ${linkStyle}`}>
          <button type="button" className={actionStyle} onClick={() => openContacts("list")}>Open contacts</button>
          <button type="button" onClick={() => openContacts("import")}>Import contacts</button>
        </div>
        <div className={`${ruleStyle} mt-6 py-3.5`}>
          <p className="mb-3">What would you like to do?</p>
          <TaskTiles tasks={contactTasks} onTask={(index) => {
            const task = ["findEmails", "findEmails", "enrich", "employmentMatch"][index];
            navigate(`/main?tab=DataCampaigns&subtab=List&dataFileId=-1&contactsAction=list&contactTask=${task}&t=${Date.now()}`);
          }} />
        </div>
        <fieldset disabled className={`${ruleStyle} m-0 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-x-0 border-b-0 px-0 py-3.5 text-[#65736a]`} aria-label="Insights">
          <strong className="flex items-center gap-2"><Lightbulb size={18} aria-hidden="true" />Insights</strong>
          {["Funding", "Hiring", "Ask anything"].map((label) => (
            <button key={label} type="button" className="cursor-not-allowed opacity-70">{label}</button>
          ))}
        </fieldset>
      </section>
      <section className={panelStyle} aria-labelledby="dashboard-communications">
        <Illustration mail />
        <h2 id="dashboard-communications" className="text-[30px] font-bold leading-tight tracking-tight">Communications</h2>
        <p className="mb-5 mt-3 leading-7 text-[#46574e] sm:pr-[134px]">
          Personalise emails and LinkedIn messages. Manage campaigns and continue conversations.
        </p>
        <div className={`flex flex-wrap items-center gap-4 ${linkStyle}`}>
          <button type="button" className={actionStyle} onClick={() => navigate("/main?tab=Output")}>Create messages</button>
          <button type="button" onClick={() => navigate("/main?tab=Mail&mailSubTab=Inbox")}>Open communications →</button>
        </div>
        <div className="mt-auto pt-8">
          <div className={`${ruleStyle} pb-3 pt-6`}>
            <p className="mb-5">Create and send personalised messages</p>
            <TaskTiles tasks={communicationTasks} onTask={(index) =>
              navigate(`${communicationTasks[index].route}&t=${Date.now()}`)} />
          </div>
        </div>
      </section>
    </div>
  );
}
