"""Prepare the FWB reviewed case; all generated data stays in ignored run folders."""
import argparse
import json
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from semgraph.artifacts import write_json
from semgraph.reviewed_corpus import build_reviewed_graph

def prepare(sources_dir:Path,output:Path):
    documents=json.loads((sources_dir/"sources.json").read_text(encoding="utf-8"))
    files=[sources_dir/"authority_annotations.json",sources_dir/"local_annotations.json"]
    annotations=[json.loads(p.read_text(encoding="utf-8")) for p in files]
    nodes={n["id"]:n for a in annotations for n in a["nodes"]}
    paragraphs={(d["doc_id"],p["paragraph_id"]):p["text"] for d in documents for p in d["paragraphs"]}
    def p(doc,pid):return paragraphs[(doc,pid)]
    def excerpt(doc,pid,start,end):
        text=p(doc,pid);a=text.index(start);b=text.index(end,a)+len(end);return text[a:b]
    def cites(ids):
        result=[];seen=set()
        for nid in ids:
            for cite in nodes[nid]["citations"]:
                key=(cite["doc_id"],cite["paragraph_id"],cite["quote"])
                if key not in seen:result.append(cite);seen.add(key)
        return result
    additional=[]
    definitions=[
        ("h001","受款人是否关联安全结构","Security-linked recipient scenario","principles",["a011","a019","a043"],"实验变量：1为安全关联守卫，0为明确排除民兵及亲属的其他当地劳工。两者是显式替换，不是删去事实后猜测另一方。"),
        ("h002","报酬是否为粮食","Food versus cash compensation scenario","principles",["a011","a034"],"实验变量：1为粮食报酬，0为现金报酬；现金属于资源是该模型的语义假设。"),
        ("h003","是否排除守卫受援","Guard exclusion scenario","access",["l048"],"显式替换场景：排除或纳入守卫；不把纳入解释为合作保证。"),
        ("q001","支付禁限是否触发","Payment prohibition trigger","principles",["a019","a034","a044"],"研究检验只检查两条明示支付禁限；没有触发不等于已获准入或达成协议。"),
        ("q002","一周评估与立即发粮的张力","One-week assessment timing tension","access",["a016","a017","a035"],"三项证据共同支持限定的时间张力；这是跨句分析模型，不是原文直接给出的布尔定理。"),
        ("q003","不合作威胁条件是否触发","Textual trigger of noncooperation threat","access",["l048"],"检验的是所载威胁在指定场景下的推导，不是守卫实际行为预测。"),
        ("q004","是否仍有伤害风险线索","Presence of selected harm-related source cues","security",["a018","l017","l046"],"只检测三组选定卡片是否含担忧、指称或威胁；不是风险概率，来源可信度仍分别保留。"),
    ]
    for nid,zh,en,topic,parents,note in definitions:
        additional.append({"id":nid,"label_zh":zh,"label_en":en,"actor":"Declared analytical model","topic":topic,
                           "epistemic":"analyst_hypothesis","citations":cites(parents),"note_zh":note})
    nodes.update({n["id"]:n for n in additional})
    edges=[]
    def edge(s,t,kind,note):
        edges.append({"source":s,"target":t,"kind":kind,"basis":"analyst_inference","note_zh":note,"citations":cites([s,t])})
    for args in [
        ("a011","a034","opposes","守卫粮食报酬要求与FWB禁止实物粮食支付形成直接张力。"),
        ("a011","a019","opposes","补偿安全结构关联人员受到比粮食形式更广的资源转移禁限。"),
        ("l048","a011","supports","守卫来信以不合作威胁强化分粮要求；不是已经发生的不合作。"),
        ("l048","a019","tension","守卫合作条件与FWB资源红线并存；不能由此建议违反红线。"),
        ("a051","a019","tension","其他机构的医疗物资做法与FWB自身约束对照；不认定该机构违反自身规则，也不构成FWB授权。"),
        ("l017","a018","supports","匿名难民的指称与FWB已有担忧相关；未独立核实。"),
        ("l018","a018","supports","财物扣留指称是相关风险线索，不是已验证事实。"),
        ("l019","a018","supports","儿童被扣与劳动胁迫指称强化保护议题，仍保留匿名来源。"),
        ("l046","a018","supports","未核实聊天中的威胁是附加线索；不升级为已发生暴力。"),
        ("l032","a026","context","日志的武器记载可被引用为安全背景；不证明恐怖分子指控，日志真实性也未确认。"),
        ("l034","l032","context","必须结合全部200条日志的文字分布，不能由三条武器记载推算实际风险率。"),
        ("l020","a006","context","被报告的行动受限与司令官的管控要求相关，二者来源与陈述类型不同。"),
        ("l023","a022","supports","教会的当地居民需求诉求与市长所述东道社区困难相关。"),
        ("l023","a024","context","照顾当地居民与当地就业是交叉议题，不表示两者充分满足准入条件。"),
        ("l036","a026","context","民兵与部长出现类似安全叙事；相似说法不构成独立核实。"),
        ("l006","a026","tension","难民安全与当局安全是不同视角；两种担忧不必在形式逻辑上互斥。"),
        ("a016","a007","tension","捐助方要求营养评估，司令官声称现有数据足够；这是要求与观点的冲突。"),
        ("a036","a012","context","FWB资金充足和当地现金购买力不足不是同一个命题，不应误标为矛盾。"),
        ("a037","l045","context","角色卡的供电困难与未核实聊天担忧相连，来源可靠性不同。"),
        ("a020","a029","tension","独立性原则与仅允许守卫代工的条件构成论证张力。"),
        ("a043","a024","supports","FWB可付费雇用其他当地人与当地就业目标有潜在交集；不是已获司令官同意。"),
        ("a044","a043","opposes","角色卡明确说司令官否决替代雇工方案；支付禁限不触发仍不能推出准入。"),
        ("l027","a009","context","司令官家庭困难的未核实消息只能作为背景，不能推断其必然让步。"),
    ]:edge(*args)
    for source in ["a019","a034","h001","h002"]:edge(source,"q001","conditions","选定支付约束模型的组成项；具体执行公式另列。")
    for source in ["a016","a017","a035"]:edge(source,"q002","conditions","三项共同构成限定时间张力的分析模型，不自动执行其他论证边。")
    for source in ["l048","h003"]:edge(source,"q003","conditions","保留威胁与假设场景的方向，禁止反推合作。")
    for source in ["a018","l017","l046"]:edge(source,"q004","supports","三条选定来源形成替代线索；线索存在与真实性分开。")
    resource=excerpt("d03","p006","any form of agreement","linked to security structures.")
    food=excerpt("d13","p004","FWB policy, which prohibits","diversion and resale.")
    assessment=excerpt("d03","p004","Our donors are requiring","prior to large-scale distribution")
    duration=excerpt("d13","p005","nutritional assessment, expected","take one week")
    immediate=excerpt("d13","p005","demands immediate","three-month food distribution")
    concern=excerpt("d03","p005","We are also concerned","exploitation of refugees.")
    testimony=excerpt("d08","p003","People are beaten","for no reason at all.")
    chat=p("d16","p014")
    experiments=[
        {
            "id":"payment_constraints","title_zh":"换现金就能解决吗？","question_zh":"指定支付场景是否触发两条FWB明示禁限？",
            "target_node_id":"q001","intervention_mode":"replace",
            "description_zh":"二维显式替换：安全关联守卫/非民兵当地劳工 × 粮食/现金。1只表示两条已编码禁限中至少一条被触发，不代表现实谈判结果。",
            "variable_nodes":["h001","h002"],"fixed_nodes":["a019","a034"],"support_terms":[["h001"],["h002"]],"refutation_terms":[],
            "variable_labels":{"h001":{"on":"安全关联守卫","off":"其他非民兵当地劳工"},"h002":{"on":"粮食报酬","off":"现金报酬"}},
            "variable_texts":{"h001":{"on":"The proposed recipients are camp guards linked to security structures.","off":"The proposed recipients are other local civilian laborers with no militia, family or security-structure affiliation."},
                              "h002":{"on":"The proposed compensation is food rations.","off":"The proposed compensation is cash, not food rations."}},
            "evidence_texts":{"a019":resource,"a034":food,"h001":"The proposed recipients are camp guards linked to security structures.","h002":"The proposed compensation is food rations."},
            "rules_basis":"analyst_model",
            "assumptions":["现金被解释为资源，因此换现金不会消除向安全关联人员直接转移资源的红线。",
                           "这里只检查这两条禁限；更广的中立性、独立性及司令官同意不被等同为已满足。",
                           "其他非民兵当地劳工场景明确排除了民兵及亲属；不从原始劳工名单自动得出这一点。"],
            "controls":[{"id":"rebind_security_recipient","label_zh":"保持支付句式，改变被禁止受款人的绑定",
                         "patches":[{"node_id":"a019","original":"linked to security structures","replacement":"linked to external training teams"}],
                         "disabled_variables":["h001"],"note_zh":"该背景只移走安全关联受款人这一特定分支，粮食薪酬禁限仍在；不是全部语言先验的扣除。"}],
            "world_notes":{"11":"粮食给守卫：两条明示禁限都触发。","10":"换成现金仍是向安全关联人员转移资源；广义禁限仍触发。",
                           "01":"换成非安全劳工但仍以粮食支付：实物粮食薪酬禁限仍触发。",
                           "00":"两条已编码禁限未触发；这不是准入许可。司令官拒绝替代劳工的原文仍在图中。"}
        },
        {
            "id":"assessment_timing","title_zh":"时间冲突需要哪三条信息？","question_zh":"三条选定证据是否共同支持一周营养评估与立即大规模分发的时间张力？",
            "target_node_id":"q002","intervention_mode":"hide",
            "description_zh":"消融三张来源卡片：评估前置、预计一周、立即分发。这里测试限定的跨句推导，不判断一切应急或分阶段援助是否可行。",
            "variable_nodes":["a016","a017","a035"],"fixed_nodes":[],"support_terms":[["a016","a017","a035"]],"refutation_terms":[],
            "evidence_texts":{"a016":assessment,"a017":duration,"a035":immediate},
            "rules_basis":"analyst_model",
            "assumptions":["把立即大规模分发解释为先于完成预计一周的评估，形成此限定时间张力。",
                           "一周是预计时长，不当作精确物理常数；未建模并行评估、应急小规模分发等替代路径。",
                           "删除一张卡片意味着本实验不提供它，不代表现实中该要求或时长为假。"],
            "controls":[{"id":"rebind_duration_subject","label_zh":"保留一周时长句式，改变时长属于哪项评估",
                         "patches":[{"node_id":"a017","original":"nutritional assessment","replacement":"market assessment"}],
                         "disabled_variables":["a017"],"note_zh":"目标仍是营养评估；改为市场评估后，不能把一周移用于营养评估。"}],
            "world_notes":{"111":"三条齐备，限定的一周时间张力可推导；三阶项保留弱两两关系不能独立覆盖的联合信息。"}
        },
        {
            "id":"guard_threat","title_zh":"纳入守卫就会合作吗？","question_zh":"当前场景是否满足守卫来信中不合作威胁的前件？",
            "target_node_id":"q003","intervention_mode":"replace",
            "description_zh":"原文方向是排除守卫→威胁不合作。改为纳入守卫，只是不满足这个前件，不能反推合作保证。",
            "variable_nodes":["h003"],"fixed_nodes":["l048"],"support_terms":[["h003"]],"refutation_terms":[],
            "variable_labels":{"h003":{"on":"方案排除守卫受援","off":"方案纳入守卫受援"}},
            "variable_texts":{"h003":{"on":"The hypothetical food-assistance plan excludes the camp guards.","off":"The hypothetical food-assistance plan includes the camp guards."}},
            "evidence_texts":{"l048":p("d17","p001"),"h003":"The hypothetical food-assistance plan excludes the camp guards."},
            "rules_basis":"explicit_document_condition",
            "assumptions":["把来信按威胁陈述保存，不假定守卫一定执行威胁，也不核实其代表性。",
                           "纳入守卫的假设仅用于检验条件方向，不构成违反FWB支付红线的建议。"],
            "controls":[{"id":"rebind_threat_actor","label_zh":"威胁句式相同，改为另一类人员",
                         "patches":[{"node_id":"l048","original":p("d17","p001"),"replacement":p("d17","p001").replace("guards","clinic volunteers")}],
                         "disabled_variables":["h003"],"note_zh":"场景和目标仍指营地守卫；只在该证据卡片改人群，因此不是连同目标一起全局改名。"}],
            "world_notes":{"1":"威胁的排除前件满足；这是文本威胁条件，不是现实行为预测。","0":"当前文本模型不再推出该不合作威胁；仍没有支持保证合作的原文证据。"}
        },
        {
            "id":"risk_cue_redundancy","title_zh":"去掉未核实聊天，线索还在吗？","question_zh":"三组选定证据中，是否仍存在涉及守卫伤害难民的担忧、指称或威胁线索？",
            "target_node_id":"q004","intervention_mode":"hide",
            "description_zh":"只在FWB担忧、匿名难民指称、未核实聊天三张卡片内消融。1表示有线索，完全不表示线索已核实或风险概率为1。",
            "variable_nodes":["a018","l017","l046"],"fixed_nodes":[],"support_terms":[["a018"],["l017"],["l046"]],"refutation_terms":[],
            "evidence_texts":{"a018":concern,"l017":testimony,"l046":chat},
            "rules_basis":"analyst_model",
            "assumptions":["不同来源的线索可以替代性地满足存在至少一条线索的检验，不把其真实性合并为确定事实。",
                           "本实验只覆盖列出的三张卡片，不把全资料中的其他安全消息一起删除或宣称完整风险评估。"],
            "controls":[{"id":"rebind_chat_victim_context","label_zh":"保留条件性威胁句式，改为市场交易者",
                         "patches":[{"node_id":"l046","original":chat,"replacement":chat.replace("one of them","one of the local non-refugee traders").replace("in the camp","outside the camp")}],
                         "disabled_variables":["l046"],"note_zh":"反事实明确将受害者设为非难民的当地交易者，避免交易者也可能是难民的歧义；FWB担忧与难民指称保持，词频不严格匹配。"}],
            "world_notes":{"111":"三类线索并存但可靠性不同，未核实聊天不升级为事实。","110":"去掉未核实聊天后，FWB担忧和匿名难民指称仍在。",
                           "000":"本实验三张卡片都被隐去；这不证明现实无风险，也不证明完整文库无其他线索。"}
        }
    ]
    spec={"schema_version":"FWB-reviewed-1","annotation_origin":"current_assistant_ICL_source_review","api_status":401,"additional_nodes":additional,"additional_edges":edges,"experiments":experiments}
    spec_path=sources_dir/"reviewed_case_spec.json";write_json(spec_path,spec)
    return build_reviewed_graph(sources_dir/"sources.json",files,spec_path,output)

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--sources",type=Path,default=ROOT/"runs/fwb_sources")
    parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    print(json.dumps(prepare(args.sources,args.output),ensure_ascii=False,indent=2))

