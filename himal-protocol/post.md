Bonus day of building Blockchain 🛠️

The 30 days are done, but I wanted to finish with one big build: Himal Protocol, a mini DeFi protocol.

In Week 3 I built DeFi pieces one at a time. This time I wired them into one system:
• Lock ETH, borrow a dollar coin (EUSD), pay 5% a year
• That interest goes straight to people who save EUSD
• If ETH falls, anyone can close an unsafe loan, even with no money of their own, using a flash loan
• Token holders vote on the rules, with a 2-day wait before any change

Think of a village cooperative: members borrow against their gold, the interest goes to the savers, and every vote is announced two days before it takes effect.

Then I attacked it. An attacker borrowed 2 million EUSD for one transaction to make the pool say 1 ETH = $49,528. The protocol ignored the fake price, and the attack cost him 3,374 EUSD.

5,890 random actions, 0 broken rules. 36 of 36 planted bugs caught.

Lesson: the worst bugs live between contracts, not inside them.

Code: https://github.com/Khadka1996/30-Days-of-Building-Blockchain/tree/main/himal-protocol

#Blockchain #DeFi #Solidity #Web3 #BuildInPublic
