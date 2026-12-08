import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { purgeExpiredDemos } from '@/lib/shop-deletion';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request) {
  // Optional security check if triggered externally (like via Vercel Cron or GitHub Actions)
  const authHeader = req.headers.get('authorization');
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  try {
    // --- 1. DELETE DEMO ACCOUNTS PAST THEIR 24 HOURS (shop, its data, images and demo user) ---
    const demo = await purgeExpiredDemos(100);
    if (demo.failed) console.error(`Demo cleanup: ${demo.failed} shop(s) failed to delete`);

    // --- 2. EXISTING TELEGRAM CLEANUP LOGIC ---
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    let deletedTelegramCount = 0;
    let failedTelegramCount = 0;
    let processedTelegramRequests = 0;

    if (botToken) {
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const expiredRequests = await prisma.staffCallRequest.findMany({
          where: {
            telegramMessageId: { not: null },
            telegramChatId: { not: null },
            telegramSentAt: { lte: twentyFourHoursAgo },
          },
          take: 50, 
        });

        processedTelegramRequests = expiredRequests.length;

        for (const alert of expiredRequests) {
          try {
            const res = await fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: alert.telegramChatId,
                message_id: alert.telegramMessageId
              })
            });

            if (res.ok || res.status === 400) {
              await prisma.staffCallRequest.update({
                where: { id: alert.id },
                data: { telegramMessageId: null } 
              });
              deletedTelegramCount++;
            } else {
              failedTelegramCount++;
              console.error(`Telegram delete failed for record ${alert.id}:`, await res.text());
            }
          } catch (err) {
            failedTelegramCount++;
            console.error(`Network error while deleting record ${alert.id}:`, err);
          }
        }
    } else {
        console.warn("Telegram Bot Token is missing, skipping telegram cleanup.");
    }

    return NextResponse.json({ 
      success: true, 
      message: "Cleanup tasks complete", 
      demoShops: demo,
      telegramAlerts: {
          processed: processedTelegramRequests,
          deletedOrCleared: deletedTelegramCount,
          failed: failedTelegramCount
      }
    });

  } catch (error) {
    console.error("Cleanup cron failed:", error);
    return NextResponse.json({ error: "Internal server error during cleanup tasks" }, { status: 500 });
  }
}