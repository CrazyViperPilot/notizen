-- Gitarre: Papiersorten Gitarrentabs (tab) und Akkorde (chord).

ALTER TABLE {pages} MODIFY paper ENUM('blank','lined','grid','dotted','vocab','lin1','lin2','lin3','lin4','math','coord','mm','music','iso','tab','chord') NOT NULL DEFAULT 'blank';
