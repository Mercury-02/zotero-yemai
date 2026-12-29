// Single source for native tools, page titles and the compact sidebar.
var WorkNavigation=(()=>{
const tabs=[
 ['desk','全部图版','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
 ['selected','关联文献','M5 2h10l4 4v16H5z M14 2v5h5 M8 12h8 M8 16h6'],
 ['fig','本机图版','M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M15 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0'],
 ['inbox','解读笔记','M4 3h13a2 2 0 0 1 2 2v16H5a2 2 0 0 1-2-2V5q0-2 1-2 M3 17h16 M7 8h8 M7 11h5'],
 ['daily','每日选读','M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M9 15l2 2 4-4'],
 ['radar','文献雷达','M21 12a9 9 0 1 1-9-9 M17 12a5 5 0 1 1-5-5 M12 12l8-8 M17 4h3v3'],
 ['write','拾页写作','M4 17l-1 4 4-1L21 6l-3-3z M15 6l3 3 M12 21h9'],
 ['protocols','SOP / Protocol','M7 4H4v17h16V4h-3 M8 2h8v5H8z M8 11h8 M8 15h6'],
 ['settings','设置与备份','M3 7h6m4 0h8M3 17h11m4 0h3 M9 5h4v4H9z M14 15h4v4h-4z']
];
const labels=new Map(tabs.map(([key,label])=>[key,label]));
labels.set('queue','入库进度');labels.set('library','返回我的文库');
const menu=['daily','queue','radar','write','protocols','inbox','settings','library'];
const groups={daily:'文献与阅读',write:'写作与方法'};
return {tabs,groups,tools:menu.map(k=>[k,labels.get(k)]),
 sidebar:menu.filter(k=>!['queue','inbox','library'].includes(k)).map(k=>[k,labels.get(k)])};
})();
