-- Agent D seeds: public-fact knowledge drafts for owner review.
-- Both documents are unpublished drafts (published_revision NULL): Qing
-- never serves them until the owner publishes. No existing rows are touched.
-- The weekend buffet is deliberately NOT seeded as a product row: the
-- frozen menu baseline counts DB products, so the buffet ships as a
-- validated draft payload in dist/server/catalog-rules.js for the owner to
-- create and approve through the normal menu flow.
INSERT INTO qing_knowledge(id,title,category,body,file_key,file_name,file_size,updated_at,updated_by,revision,published_revision,published_at)
SELECT 'd0000000-0000-4000-8000-000000000001','湖畔品牌与主厨介绍','brand',
 '湖畔餐厅（HU PAN Restaurant & Lounge）隶属赢记集团，坐落于迪拜云溪港（The Grand, Dubai Creek Harbour），以地道、正宗的传统中餐为宗旨。港式点心由粤菜师傅制作，川菜由四川师傅掌勺，日料由日本师傅制作，拉面由来自中国甘肃省的师傅制作，北京烤鸭由曾在全聚德工作的师傅呈现。我们希望把各地的地道风味带到迪拜，让客人在水岸景致中享受用餐。Hu Pan, part of Ying Ji Group, sits by the water at Dubai Creek Harbour and is dedicated to authentic traditional Chinese cuisine: Cantonese dim sum, Sichuan dishes, Japanese dishes, Gansu hand-pulled noodles, and Peking duck by a chef who worked at Quanjude.',
 NULL,NULL,NULL,1767139200000,'system-seed',1,NULL,NULL
WHERE NOT EXISTS (SELECT 1 FROM qing_knowledge WHERE id='d0000000-0000-4000-8000-000000000001');
--> statement-breakpoint
INSERT INTO qing_knowledge(id,title,category,body,file_key,file_name,file_size,updated_at,updated_by,revision,published_revision,published_at)
SELECT 'd0000000-0000-4000-8000-000000000002','门店公共信息与常见问题','service',
 '门店地址：The Grand, Dubai Creek Harbour, Dubai, UAE（Shop 11 + 12）。停车：Marina Parking 地下停车场，免费停车 4 小时。电话与 WhatsApp：+971 58 588 6266。客服邮箱：hupan@yingji.me。Instagram：@hupan_dxb。着装：没有特别着装要求。儿童：欢迎儿童，没有特别限制。宠物：可安排户外座位。包间：最大海景包间（12–16 人）最低消费 AED 6,000、订金 AED 1,000；中型包间（每间 6–8 人）最低消费 AED 3,000、订金 AED 500；小包间（4 人）最低消费 AED 1,500、订金 AED 500。非包间预约不收订金。VIP-1 临时取消订金不予退还，临时取消的具体时间界限由餐厅另行确认；收取订金前会向客人展示适用规则。清真：餐厅提供清真食品，目前没有专门的清真认证证书。过敏原：请提前告知过敏情况，由厨房核实；无法保证完全无过敏原。下午茶与咖啡：营业期间均可点单，种类及价格见菜单。活动与包场：由门店沟通安排。',
 NULL,NULL,NULL,1767139200000,'system-seed',1,NULL,NULL
WHERE NOT EXISTS (SELECT 1 FROM qing_knowledge WHERE id='d0000000-0000-4000-8000-000000000002');
