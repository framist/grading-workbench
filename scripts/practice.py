"""Fictional student work. Each line is one ruled line. A tilde crosses out a false start.
Brackets distinguish the intended occurrence when an excerpt appears more than once.
"""

SHEETS = [
    dict(
        font="Inkfree.ttf", points=[9, 4, 4, 2],
        answer="""I took my notebook and ran to the garden.
My shoes sank into the mud. How could I save the beans?
The work there teach me something I had
never learned from a book. Under a leaf I founded two
small holes. One of them was full with water.
A boy told me he had tried to dig a chanel, but
the ~mud soil was too wet for him to finished it.
We knelt down, dug together. To my surprised,
a thin stream ran accross the path. Before leave,
I drew a little map and asked [him] add his name.

The holes were dry.
My map was still there, someone had draw a
blue line from our channel to the old metal pail.
Several tiny footprints [was] leading up to it.
I opened my notebook. For the first time, I didn't
counted the leaves. Instead, I wrote a question
beside my little star. Who had ~took carried the water
to the next bed? I left my pencil on the gate,
hoped someone would write back.""",
        marks=[
            ("teach", "underline", "taught", "这次劳动发生在周五，和前面的 took、ran 一样用过去式。"),
            ("founded", "underline", "found", "发现小洞用 find 的过去式 found。founded 表示创立。"),
            ("full with", "circle", "", "表示洞里满是水，用 full of water 或 filled with water。"),
            ("chanel", "underline", "channel", "水渠 channel 中间有两个 n。"),
            ("finished", "underline", "finish", "too wet for him to 后接动词原形。"),
            ("down, dug", "circle", "", "两个动作共用主语 We，用 and 连接，写成 knelt down and dug。"),
            ("surprised", "underline", "surprise", "to my surprise 中 my 后要接名词，surprised 描写人的感受。"),
            ("accross", "underline", "across", "across 中只有一个 c。"),
            ("leave", "underline", "leaving", "before 后没有另一个主语，写成 Before leaving。"),
            ("him", "caret", "to", "请他签名用 ask him to add his name。"),
            ("there, someone", "circle", "", "地图还在，但多了一条线。两个完整分句之间可加 but，突出变化。"),
            ("draw", "underline", "drawn", "画线早于周一回来，保留 had，后接过去分词 drawn。"),
            ("was", "underline", "were", "主语 footprints 是复数，谓语应与它一致。"),
            ("counted", "underline", "count", "didn't 已标明过去时，后面的动词用原形。"),
            ("hoped", "underline", "hoping", "我把铅笔留下，希望有人回信。用 hoping 作伴随状语。"),
            ("write back", "note", "Good ending!", "把铅笔留给下一位观察者，回应了题干里取走最后一支铅笔的细节。"),
        ],
        reasons=["小洞、木桶和铅笔都在新情节里派上了用场。", "地图串起两段，可补一句交代把图留在了哪里。",
                 "需核对动词形式、并列分句和字母双写，注意复数主语与谓语的一致。", "脚印和蓝线把读者引向结尾的问题。"],
    ),
    dict(
        font="segoepr.ttf", points=[8, 4, 3, 2],
        answer="""Our group decided to growing tomatoes on
a higher bed where the soil was still
dry. Everyone bring a bottle to water them. I kept
a record of how much water we had use. Suddenly
a little boy took away my bottle. I was so angry
that I shouted to him. He pointed at the puddle
and asked me why did we need more water.
I couldn't say nothing. He put the bottle down,
picked up three ~sticks labels and ran away.
I wondered what he was going to do.

He had left three
paper labels in a tray near the gate. On the first
one he had written date. On the second he
had drew a picture of the wet bed. The last one
was empty. I was about to throw away it while
he stoped me. He wanted [me] write down how
the soil felt. I touched it careful and wrote
"Still wet." We put the bottles back. From then on,
we checked the soil before watered the plants.""",
        marks=[
            ("growing", "underline", "grow", "decide to do 表示决定做某事，to 后用 grow。"),
            ("bring", "underline", "brought", "这里叙述周五带水的动作，应与 decided 的过去时一致。"),
            ("use", "underline", "used", "had 后面接过去分词，表示当时已经用掉的水量。"),
            ("shouted to", "refine", "shouted at", "shouted to 偏向大声招呼。若想突出当时的怒气，shouted at 更贴切。"),
            ("why did we", "circle", "", "间接问句用陈述语序，写成 why we needed more water。"),
            ("nothing", "underline", "anything", "couldn't 已表示否定。这里想表达一句话也说不出，宜用 anything。"),
            ("written", "caret", "the", "指标签上记下的日期，用 write down the date 或 write the date。"),
            ("drew", "underline", "drawn", "had 后用过去分词 drawn，和上一句 had written 对应。"),
            ("throw away it", "circle", "", "宾语是代词 it 时放在动词和副词之间，写成 throw it away。"),
            ("while", "underline", "when", "刚要扔掉就被拦住，用 was about to … when …。"),
            ("stoped", "underline", "stopped", "stop 以重读的短元音加单个辅音结尾，过去式双写 p。"),
            ("me", "caret", "to", "要某人做某事用 want somebody to do。"),
            ("careful", "underline", "carefully", "修饰触摸的动作 touched，用副词。"),
            ("Still wet", "praise", "", "两词记录给出了不浇水的理由，也回应了男孩的提问。"),
            ("watered", "underline", "watering", "before 后直接接动词时用 watering。也可以补出主语，写 before we watered。"),
        ],
        reasons=["用三张标签回应了观察的要求，从豆苗转到种番茄的动机略显突然。", "男孩拿走水瓶制造悬念，第二段用记录解开。不同日期的湿度还可以写得更清楚。",
                 "需复习动词变化、间接问句语序和代词位置。", "简短的土壤记录比笼统说学到知识更具体。"],
    ),
    dict(
        font="mvboli.ttf", points=[9, 5, 5, 2],
        answer="""I stared at my six little stars.
The caretaker was right. I had spent three days
looking at the leaves without notice what was
under them. There, safe from the rain, [was] two
ants carrying a seed. I watched them to climb onto
a wooden label, only to fall back into the mud.
With the help of another volunteer, I laid a row
of flat ~rocks stones across the puddle. A minute
later the ants found their own bridge. I sketched
it on my notebook and went home.

A line of footprints
led from the gate to the stones. Someone had
moved the last stone more closer to the bed.
Beside my drawing I found a smaller one, signed
by a girl from the next class. She explained me
that the last step had been too wide for her.
I smiled and handed her my pencil. Never before
had I thought a garden could taught me so much
about the people who shared it.""",
        marks=[
            ("six little stars", "circle", "", "再读题干。六是叶子的数量，原文只在数字旁画了一颗星。"),
            ("notice", "underline", "noticing", "without 是介词，后接动名词 noticing。"),
            ("was", "underline", "were", "倒装句真正的主语是 two ants，要用复数 were。"),
            ("to climb", "circle", "", "watch 在这里接宾语和动词原形，写 watched them climb。"),
            ("on", "underline", "in", "指把图画在笔记本内页，用 in my notebook。"),
            ("their own bridge", "praise", "", "蚂蚁眼中的桥和下一段人的脚印相互照应。"),
            ("more", "strike", "", "closer 已是比较级，删掉 more。"),
            ("explained", "caret", "to", "explain 后接听者时要用 to，写成 explained to me that …。"),
            ("taught", "underline", "teach", "情态动词 could 后要用动词原形。"),
            ("last step", "note", "Whose steps are missing?", "女孩够不到最后一块石头的细节很有说服力。可以再想想谁也需要这座桥。"),
        ],
        reasons=["从叶下观察写到蚂蚁过桥，再写女孩挪石，材料线索贯穿始终。", "两段以同一张图和石桥衔接，视角转换自然。", "主要问题在动词形式、比较级和介词。",
                 "石桥形成画面。开头的六颗星与原文只画了一颗星不符。"],
    ),
    dict(
        font="BRADHITC.TTF", points=[8, 3, 3, 2],
        answer="""I felt very disappointing when I saw the
garden. All the beans looked nearly dead.
I wanted to pull out them, but the caretaker
stopped me again. He suggested me to look under
a leaf. To my suprise, a little green head came
out of the soil. I was too excited that I nearly
stepped on it. We put [a] old pail beside the bed
and dig a hole for the rainwater. I made a
~picture sign to warn others, then I went home
without [wrote] anything in my notebook.

My sign lay in mud
and there were many footstep near the plant.
I thought it was dead. However, a wooden label
stood in front of it. On it [were] a message from
the others. They had took turn to protect it.
I was deep moved by what they had did for me.
I hurried back the classroom and wrote down
the story. Only then I understood that one small
plant needed the care of so many people.""",
        marks=[
            ("disappointing", "underline", "disappointed", "描写我感到失望用 disappointed，disappointing 用来形容令人失望的事物。"),
            ("pull out them", "circle", "", "宾语是代词时放在 pull 和 out 之间，写成 pull them out。"),
            ("suggested me to", "circle", "", "可用 advised me to look 或 suggested that I look。"),
            ("suprise", "underline", "surprise", "surprise 里有两个 r，第一个在 p 前面。"),
            ("too", "underline", "so", "后面是 that 引导的结果从句，用 so excited that …。"),
            ("a", "underline", "an", "old 以元音音素开头，应写 an old pail。"),
            ("dig", "underline", "dug", "和过去时的 put 并列，dig 也用过去式。"),
            ("others, then", "circle", "", "then 本身不能连接两个独立分句，可写 others and then I went home。"),
            ("wrote", "underline", "writing", "介词 without 后接动名词，写 without writing。"),
            ("footstep", "underline", "footsteps", "many 后用可数名词复数。"),
            ("were", "underline", "was", "倒装句的主语是后面的 a message，谓语应为单数。"),
            ("took", "underline", "taken", "过去完成时用 had taken turns。"),
            ("turn", "underline", "turns", "轮流做某事用 take turns to do。"),
            ("deep", "underline", "deeply", "形容感动的程度用副词 deeply。"),
            ("did", "underline", "done", "had 后应接过去分词 done。"),
            ("back", "caret", "to", "表示返回某处，用 back to the classroom。"),
            ("Only then I", "circle", "", "Only then 位于句首，主句部分倒装，写 Only then did I understand。"),
            ("protect it", "note", "How did they protect it?", "接着写轮流照看的具体动作，也交代一下幼苗的状况。"),
        ],
        reasons=["幼苗与警示牌承接了观察任务，伙伴如何保护它还可以展开。", "从以为幼苗已死到读到留言的转折略快。", "非谓语、过去分词与倒装需要集中复习。",
                 "绿色小脑袋的细节生动，后段 it 的指代可再清楚些。"],
    ),
    dict(
        font="Inkfree.ttf", points=[8, 4, 4, 2],
        answer="""The rain had washed all the ink
off the labels. My job was to made signs that
would last longer. I picked up a broken tray and
cut it into small piece. On each one I drawed a leaf
instead of write the name. A younger student
asked me whether was the green tomato an apple.
I couldn't help laughed. Then I saw how seriously
he was. I gave him a pencil and let him [to] draw
a little tomato beside my leaf. He promised
come back and check it after the weekend.

New signs stood
beside the ~path beans. Each of them were a little
different. The boy had asked his friends to draw
what they had [saw]. One picture showed the holes
in the soil. Another showed a snail asleep under
a leaf. I thanked him for give me a new idea.
Next to my six, I drew the snail. For the first
time, there was something in my notebook that
I could never have count.""",
        marks=[
            ("made", "underline", "make", "这里用不定式说明任务，to 后接动词原形 make。"),
            ("piece", "underline", "pieces", "把托盘剪成了多片，下句也写了 each one，应使用复数。"),
            ("drawed", "underline", "drew", "draw 是不规则动词，叙述当时画叶子的动作要用 drew。"),
            ("write", "underline", "writing", "instead of 中 of 是介词，后接动名词。"),
            ("whether was the green tomato", "circle", "", "间接问句用陈述语序，写成 whether the green tomato was an apple。"),
            ("laughed", "underline", "laughing", "忍不住笑用 couldn't help laughing。"),
            ("seriously", "underline", "serious", "这里作 was 的表语，形容男孩神情认真，用形容词。"),
            ("to", "strike", "", "let somebody do something，删掉 draw 前的 to。"),
            ("promised", "caret", "to", "答应回来用 promise to come back。"),
            ("were", "underline", "was", "主语是 Each，谓语用单数，不能被 them 带偏。"),
            ("saw", "underline", "seen", "在 had 后面用 see 的过去分词 seen。"),
            ("give", "underline", "giving", "thank somebody for doing something，介词 for 后接动名词。"),
            ("count", "underline", "counted", "could have 后接过去分词。"),
            ("never have", "note", "What did the numbers miss?", "蜗牛也能数。可以写清楚数字无法记录的是伙伴留意到的细节。"),
        ],
        reasons=["标签、六片叶子和洞都接上了原文。可以先交代花园里也有番茄。", "男孩画第一个标牌，引出同伴周末补画，因果清楚。",
                 "有多处动词形式问题，也要留意 each 作主语时的单复数。", "图画替代文字的情节有新意，末句对比还可更准确。"],
    ),
]
